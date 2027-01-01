"use server";

import crypto from "crypto";
import { z } from "zod";
import { and, count, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { signupAttempts, userLocations, users, waiverSignatures, waiverTemplate } from "@/db/schema";
import { getClientIp, hashPassword } from "@/lib/auth";
import { CONTACT_ERROR_MESSAGES, formatPhone, isValidEmail, isValidName, isValidPhone } from "@/lib/contact";
import { PARTNER_PLATFORMS, isPartnerPlatform } from "@/lib/partners";
import { logAudit } from "@/lib/logging";
import { isEnabledPartner } from "@/lib/partnerSettings";
import { loadStudioLocale } from "@/lib/settings";

const SIGNUP_RATE_LIMIT = 3;
const SIGNUP_RATE_WINDOW_MS = 15 * 60 * 1000;

const partnerSchema = z.object({
  name: z.string().min(2, "Enter your full name.").refine(isValidName, CONTACT_ERROR_MESSAGES.invalid_name),
  email: z.string().email("Enter a valid email.").refine(isValidEmail, CONTACT_ERROR_MESSAGES.invalid_email),
  phone: z.string().min(1, "Enter your phone number.").refine(isValidPhone, CONTACT_ERROR_MESSAGES.invalid_phone),
  dob: z
    .string()
    .min(1, "Enter your date of birth.")
    .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date of birth.")
    .refine((v) => {
      const d = new Date(v);
      return d <= new Date() && d.getFullYear() > 1900;
    }, "Enter a valid date of birth.")
    .refine((v) => {
      const cutoff = new Date();
      cutoff.setFullYear(cutoff.getFullYear() - 18);
      return new Date(v) <= cutoff;
    }, "You must be 18 or older to register. Please contact the studio to enroll a minor."),
  platform: z.string().refine(isPartnerPlatform, "Choose ClassPass or Gympass."),
  signedName: z.string().min(2, "Type your name to sign the waiver."),
  agree: z.string().refine((v) => v === "on", "You must accept the waiver to register."),
});

export type PartnerRegistrationResult =
  | { ok: true; name: string; platformLabel: string; alreadyRegistered: boolean }
  | { ok: false; error: string }
  | null;

/**
 * One-time registration for ClassPass / Gympass customers: they book and
 * pay through that app, so all they need here is a profile, which platform
 * they come from, and a signed liability waiver — no password and no
 * package. Staff can then check them into classes as a partner visit.
 *
 * Someone who already has a profile (an earlier registration, or a regular
 * member) isn't turned away: their platform is recorded and a waiver
 * signature added if they don't have one yet.
 */
export async function registerPartnerAction(
  _prev: PartnerRegistrationResult,
  formData: FormData
): Promise<PartnerRegistrationResult> {
  await loadStudioLocale();
  // Same bot protection as the regular signup form.
  if (String(formData.get("website") || "").trim() !== "") {
    return { ok: false, error: "Something went wrong. Please try again." };
  }
  const ip = getClientIp();
  const since = new Date(Date.now() - SIGNUP_RATE_WINDOW_MS);
  const [{ recentAttempts }] = await db
    .select({ recentAttempts: count() })
    .from(signupAttempts)
    .where(and(eq(signupAttempts.ip, ip), gte(signupAttempts.createdAt, since)));
  if (recentAttempts >= SIGNUP_RATE_LIMIT) {
    return { ok: false, error: "Too many attempts from this network. Please try again in a few minutes." };
  }
  await db.insert(signupAttempts).values({ ip });

  const locationIds = formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));
  const parsed = partnerSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  if (locationIds.length === 0) return { ok: false, error: "Choose the studio you'll attend." };
  const data = parsed.data;
  const platform = data.platform as keyof typeof PARTNER_PLATFORMS;
  if (!(await isEnabledPartner(platform))) return { ok: false, error: "That platform isn't accepted here." };
  const platformLabel = PARTNER_PLATFORMS[platform];
  const email = data.email.toLowerCase().trim();

  const template = await db.query.waiverTemplate.findFirst({ where: eq(waiverTemplate.kind, "adult"), orderBy: [desc(waiverTemplate.version)] });
  const waiverVersion = template?.version ?? 1;

  const existing = await db.query.users.findFirst({
    where: eq(users.email, email),
    with: { signatures: true },
  });
  if (existing) {
    if (existing.role !== "customer") {
      return { ok: false, error: "That email is already in use. Please contact the studio." };
    }
    await db.update(users).set({ partnerPlatform: platform }).where(eq(users.id, existing.id));
    if (existing.signatures.length === 0) {
      await db.insert(waiverSignatures).values({ userId: existing.id, signedName: data.signedName, version: waiverVersion });
    }
    await logAudit({
      actorId: existing.id,
      actorName: existing.name,
      action: "partner_registration",
      targetType: "customer",
      targetId: existing.id,
      details: { platform, existingAccount: true },
    });
    return { ok: true, name: existing.name, platformLabel, alreadyRegistered: true };
  }

  // No password: they never need to log in to book (that happens in
  // ClassPass/Gympass). A random, never-revealed hash keeps the account
  // un-loginable until they choose one via "Forgot password" — e.g. if they
  // later buy a package directly.
  const passwordHash = await hashPassword(crypto.randomBytes(32).toString("hex"));
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash,
      name: data.name.trim(),
      phone: formatPhone(data.phone),
      dob: data.dob,
      role: "customer",
      partnerPlatform: platform,
    })
    .returning();
  await db.insert(userLocations).values(locationIds.map((locationId) => ({ userId: user.id, locationId })));
  await db.insert(waiverSignatures).values({ userId: user.id, signedName: data.signedName, version: waiverVersion });

  await logAudit({
    actorId: user.id,
    actorName: user.name,
    action: "partner_registration",
    targetType: "customer",
    targetId: user.id,
    details: { platform },
  });

  return { ok: true, name: user.name, platformLabel, alreadyRegistered: false };
}
