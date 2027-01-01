"use server";

import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { locations, paymentMethods, studioSettings, users, waiverTemplate, classTypes } from "@/db/schema";
import { hashPassword, createSession } from "@/lib/auth";
import { setupTokenOk, starterWaiver } from "@/lib/setup";
import { hexToRgb } from "@/lib/theme";
import { METHOD_PRESETS } from "@/lib/payments";
import { stripeConfigured } from "@/lib/stripe";
import { logAudit } from "@/lib/logging";

export type SetupResult = { error: string } | null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MANUAL_KINDS = ["zelle", "venmo", "paypal", "cashapp", "bank_transfer", "cash"] as const;

function text(formData: FormData, key: string, max: number): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

/**
 * First-run setup for a school's new copy of the app: creates its settings,
 * its first admin, its first studio, a starter waiver and its payment
 * methods, all at once, then signs the admin in.
 */
export async function runSetupAction(_prev: SetupResult, formData: FormData): Promise<SetupResult> {
  if (!(await setupTokenOk(String(formData.get("token") ?? "")))) {
    return { error: "This setup link isn't valid. Ask your provider for the right link." };
  }

  const schoolName = text(formData, "schoolName", 160);
  const contactEmail = text(formData, "contactEmail", 255).toLowerCase();
  const contactPhone = text(formData, "contactPhone", 40);
  let websiteUrl = text(formData, "websiteUrl", 500);
  const brandColor = text(formData, "brandColor", 7);
  const accentColor = text(formData, "accentColor", 7);
  const adminName = text(formData, "adminName", 160);
  const adminEmail = text(formData, "adminEmail", 255).toLowerCase();
  const password = String(formData.get("password") ?? "");
  const studioName = text(formData, "studioName", 160);
  const studioAddress = text(formData, "studioAddress", 500);
  const classTypeName = text(formData, "classTypeName", 160);

  if (schoolName.length < 2) return { error: "Enter your school's name." };
  if (contactEmail && !EMAIL_RE.test(contactEmail)) return { error: "The school contact email doesn't look right." };
  if (websiteUrl && !/^https?:\/\//i.test(websiteUrl)) websiteUrl = `https://${websiteUrl}`;
  if (!hexToRgb(brandColor) || !hexToRgb(accentColor)) return { error: "Pick both colours." };
  if (adminName.length < 2) return { error: "Enter your name for the admin login." };
  if (!EMAIL_RE.test(adminEmail)) return { error: "Enter a valid email for the admin login." };
  if (password.length < 10) return { error: "Choose an admin password of at least 10 characters." };
  if (password !== String(formData.get("password2") ?? "")) return { error: "The two passwords don't match." };
  if (studioName.length < 2) return { error: "Enter the name of your first studio or location." };
  const timezone = text(formData, "timezone", 64);
  const currency = text(formData, "currency", 3).toUpperCase();
  const locale = text(formData, "locale", 20);
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    if (!Intl.supportedValuesOf("currency").includes(currency) || Intl.getCanonicalLocales(locale).length !== 1) throw 0;
  } catch {
    return { error: "Pick a time zone, currency and format from the lists." };
  }

  const cardPaymentsEnabled = formData.get("cardPaymentsEnabled") === "on" && (await stripeConfigured());
  const methods = MANUAL_KINDS.filter((k) => formData.get(`method_${k}`) === "on").map((kind, i) => {
    const preset = METHOD_PRESETS[kind];
    return {
      kind,
      label: preset.label,
      recipient: text(formData, `recipient_${kind}`, 200) || null,
      instructions: null,
      askForReference: preset.askForReference,
      referenceLabel: preset.referenceLabel,
      sortOrder: i,
    };
  });

  const passwordHash = await hashPassword(password);
  const waiver = starterWaiver(schoolName);

  let admin: { id: number; name: string; email: string } | null = null;
  try {
    admin = await db.transaction(async (tx) => {
      // One setup at a time, and never once an admin exists.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(727274)`);
      const existing = await tx.execute(sql`SELECT 1 FROM users WHERE role = 'admin' LIMIT 1`);
      if (existing.length > 0) return null;

      await tx.delete(studioSettings);
      await tx.insert(studioSettings).values({
        name: schoolName,
        timezone,
        currency,
        locale,
        brandColor: brandColor.toUpperCase(),
        accentColor: accentColor.toUpperCase(),
        contactEmail: contactEmail || null,
        contactPhone: contactPhone || null,
        websiteUrl: websiteUrl || null,
        emailFromName: schoolName,
        replyToEmail: contactEmail || null,
        cardPaymentsEnabled,
        cardFeeToCustomer: false,
        classpassEnabled: false,
        gympassEnabled: false,
      });
      const [user] = await tx
        .insert(users)
        .values({ email: adminEmail, passwordHash, name: adminName, role: "admin" })
        .returning({ id: users.id, name: users.name, email: users.email });
      await tx.insert(locations).values({ name: studioName, address: studioAddress || null });
      if (classTypeName) await tx.insert(classTypes).values({ name: classTypeName, color: brandColor });
      await tx.insert(waiverTemplate).values({ kind: "adult", title: waiver.title, body: waiver.body, version: 1 });
      if (methods.length > 0) await tx.insert(paymentMethods).values(methods);
      return user;
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/users_email/.test(msg)) return { error: "That admin email is already in use." };
    throw err;
  }

  if (!admin) return { error: "This school is already set up. Sign in instead." };

  await logAudit({
    actorId: admin.id,
    actorName: admin.name,
    action: "school_setup",
    targetType: "studio_settings",
    details: { schoolName, studioName, cardPaymentsEnabled, methods: methods.map((m) => m.label) },
  });

  await createSession({ userId: admin.id, role: "admin", name: admin.name, email: admin.email });
  redirect("/admin?welcome=1");
}
