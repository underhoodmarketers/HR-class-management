"use server";

import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { studioSettings } from "@/db/schema";
import { requireAdmin } from "@/lib/guards";
import { logAudit } from "@/lib/logging";
import { hexToRgb } from "@/lib/theme";
import { localeOf } from "@/lib/settings";
import { setServerStudioLocale } from "@/lib/utils";
import { currentSchool } from "@/lib/tenant";

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz);
  } catch {
    return false;
  }
}
function validCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && Intl.supportedValuesOf("currency").includes(code);
}
function validLocale(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length === 1 && tag.length <= 20;
  } catch {
    return false;
  }
}

export type SettingsResult = { ok: true; movedClasses?: number } | { ok: false; error: string } | null;

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
const LOGO_MAX_BYTES = 300 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(v: FormDataEntryValue | null, max: number): string | null {
  const s = String(v ?? "").trim().slice(0, max);
  return s || null;
}

export async function saveSettingsAction(_prev: SettingsResult, formData: FormData): Promise<SettingsResult> {
  const admin = await requireAdmin();

  const name = clean(formData.get("name"), 160);
  if (!name) return { ok: false, error: "The school name is required." };

  const brandColor = String(formData.get("brandColor") ?? "");
  const accentColor = String(formData.get("accentColor") ?? "");
  if (!hexToRgb(brandColor) || !hexToRgb(accentColor)) {
    return { ok: false, error: "Pick both colours." };
  }

  const contactEmail = clean(formData.get("contactEmail"), 255);
  const replyToEmail = clean(formData.get("replyToEmail"), 255);
  for (const e of [contactEmail, replyToEmail]) {
    if (e && !EMAIL_RE.test(e)) return { ok: false, error: `"${e}" isn't a valid email address.` };
  }

  let websiteUrl = clean(formData.get("websiteUrl"), 500);
  if (websiteUrl && !/^https?:\/\//i.test(websiteUrl)) websiteUrl = `https://${websiteUrl}`;
  if (websiteUrl) {
    try {
      new URL(websiteUrl);
    } catch {
      return { ok: false, error: "The website address doesn't look right." };
    }
  }

  const current = await db.query.studioSettings.findFirst();

  const timezone = String(formData.get("timezone") ?? "").trim();
  const currency = String(formData.get("currency") ?? "").trim().toUpperCase();
  const locale = String(formData.get("locale") ?? "").trim();
  if (!validTimeZone(timezone)) return { ok: false, error: "Pick a time zone from the list." };
  if (!validCurrency(currency)) return { ok: false, error: "Pick a currency from the list." };
  if (!validLocale(locale)) return { ok: false, error: "Pick a date and number format from the list." };
  const before = localeOf(current ?? { timezone: null, currency: null, locale: null });
  const tzChanged = timezone !== before.timeZone;
  const keepLocalTimes = formData.get("keepLocalTimes") === "on";

  // Logo: keep the current one unless a new file is uploaded or removal is ticked.
  let logoDataUrl = current?.logoDataUrl ?? null;
  const file = formData.get("logo");
  if (formData.get("removeLogo") === "on") logoDataUrl = null;
  if (file instanceof File && file.size > 0) {
    if (!LOGO_TYPES.includes(file.type)) {
      return { ok: false, error: "The logo must be a PNG, JPG, WebP or SVG image." };
    }
    if (file.size > LOGO_MAX_BYTES) {
      return { ok: false, error: "The logo must be under 300 KB." };
    }
    logoDataUrl = `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
  }

  const scaleRaw = Number(formData.get("logoScale"));
  const logoScale = Number.isFinite(scaleRaw) ? Math.min(200, Math.max(50, Math.round(scaleRaw))) : 100;

  const rate = Number(formData.get("instructorRate"));
  if (!Number.isFinite(rate) || rate < 0 || rate > 10000) {
    return { ok: false, error: "Instructor pay must be an amount between 0 and 10,000." };
  }

  const values = {
    name,
    timezone,
    currency,
    locale,
    logoScale,
    instructorRateCents: Math.round(rate * 100),
    classpassEnabled: formData.get("classpassEnabled") === "on",
    gympassEnabled: formData.get("gympassEnabled") === "on",
    tagline: clean(formData.get("tagline"), 200),
    logoDataUrl,
    brandColor: brandColor.toUpperCase(),
    accentColor: accentColor.toUpperCase(),
    contactEmail,
    contactPhone: clean(formData.get("contactPhone"), 40),
    websiteUrl,
    emailFromName: clean(formData.get("emailFromName"), 160) ?? name,
    replyToEmail,
    updatedAt: new Date(),
  };

  // Class times are stored as exact moments. Changing the time zone alone
  // would show every class at a different local time, so by default
  // upcoming classes are moved to keep their local time (6 PM stays 6 PM).
  let movedClasses = 0;
  await db.transaction(async (tx) => {
    if (current) {
      await tx.update(studioSettings).set(values).where(eq(studioSettings.id, current.id));
    } else {
      await tx.insert(studioSettings).values(values);
    }
    if (tzChanged && keepLocalTimes) {
      // "AT TIME ZONE old" gives the class's local wall-clock time; "AT TIME
      // ZONE new" reads that same wall-clock time in the new zone. One
      // statement, correct across daylight-saving changes.
      const moved = await tx.execute(sql`
        UPDATE class_sessions
        SET starts_at = (starts_at AT TIME ZONE ${before.timeZone}) AT TIME ZONE ${timezone},
            ends_at = (ends_at AT TIME ZONE ${before.timeZone}) AT TIME ZONE ${timezone}
        WHERE starts_at >= now()
        RETURNING id
      `);
      movedClasses = moved.length;
    }
  });
  setServerStudioLocale((await currentSchool()).dbSchema, localeOf(values));

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "update_settings",
    targetType: "studio_settings",
    details: {
      ...values,
      logoDataUrl: logoDataUrl ? `(${logoDataUrl.length} chars)` : null,
      ...(tzChanged ? { timezoneFrom: before.timeZone, keepLocalTimes, movedClasses } : {}),
      ...(currency !== before.currency ? { currencyFrom: before.currency } : {}),
    },
  });
  // Name, colours and logo appear on every page.
  revalidatePath("/", "layout");
  return { ok: true, movedClasses: tzChanged && keepLocalTimes ? movedClasses : undefined };
}
