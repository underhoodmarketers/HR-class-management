"use server";

import crypto from "crypto";
import { currentBaseUrl } from "@/lib/tenant";
import { redirect } from "next/navigation";
import { eq, and, gt, gte, isNull, count } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  users,
  waiverSignatures,
  passwordResetTokens,
  userLocations,
  dropInInvites,
  memberships,
  packages,
  signupAttempts,
} from "@/db/schema";
import {
  hashPassword,
  verifyPassword,
  verifyInstructorMasterPassword,
  createSession,
  destroySession,
  getSession,
  getClientIp,
} from "@/lib/auth";
import { sendPasswordResetEmail } from "@/lib/email";
import { logError } from "@/lib/logging";
import { CONTACT_ERROR_MESSAGES, formatPhone, isValidEmail, isValidName, isValidPhone } from "@/lib/contact";
import { bookDropInClass } from "@/lib/dropInClasses";
import { loadStudioLocale } from "@/lib/settings";
import { currentWaiver, isMinorDob, waiverStatus, type WaiverKind } from "@/lib/waiver";
import { setActingFamilyMember } from "@/lib/family";
import { requireUser } from "@/lib/guards";

const signupSchema = z.object({
  name: z.string().min(2, "Enter your full name.").refine(isValidName, CONTACT_ERROR_MESSAGES.invalid_name),
  email: z.string().email("Enter a valid email.").refine(isValidEmail, CONTACT_ERROR_MESSAGES.invalid_email),
  phone: z
    .string()
    .min(1, "Enter your phone number.")
    .refine(isValidPhone, CONTACT_ERROR_MESSAGES.invalid_phone),
  dob: z
    .string()
    .min(1, "Enter your date of birth.")
    .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date of birth.")
    .refine((v) => {
      const d = new Date(v);
      return d <= new Date() && d.getFullYear() > 1900;
    }, "Enter a valid date of birth."),
  instagram: z.string().optional(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  signedName: z.string().min(2, "Type your name to sign the waiver."),
  guardianRelationship: z.string().optional(),
  agree: z.string().refine((v) => v === "on", "You must accept the waiver to join."),
  next: z.string().optional(),
});

/**
 * Which waiver a new member signs: the regular one, or — under 18 — the
 * minor waiver, signed by a parent or guardian. Minors can only join once
 * the studio has saved a minor waiver.
 */
async function signupWaiver(data: { name: string; dob: string; signedName: string; guardianRelationship?: string }): Promise<
  { kind: WaiverKind; version: number; guardianRelationship: string | null } | { error: string }
> {
  if (!isMinorDob(data.dob)) {
    const t = await currentWaiver("adult");
    return { kind: "adult", version: t?.version ?? 1, guardianRelationship: null };
  }
  const t = await currentWaiver("minor");
  if (!t) return { error: "You must be 18 or older to create an account. Please contact the studio to enroll a minor." };
  const relationship = (data.guardianRelationship ?? "").trim().slice(0, 60);
  if (!relationship) return { error: "Choose how the signer is related to the participant." };
  if (data.signedName.trim().toLowerCase() === data.name.trim().toLowerCase()) {
    return { error: "A parent or guardian signs a minor's waiver. Type their name, not the participant's." };
  }
  return { kind: "minor", version: t.version, guardianRelationship: relationship };
}

// Only allow same-site relative paths — rejects protocol-relative URLs
// (e.g. "//evil.com") that browsers would treat as an external redirect.
function safeNext(next: string | undefined) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

const SIGNUP_RATE_LIMIT = 3;
const SIGNUP_RATE_WINDOW_MS = 15 * 60 * 1000;

export async function signupAction(_prev: unknown, formData: FormData) {
  await loadStudioLocale(); // dates and prices in the school's time zone and currency
  // Honeypot — real users never see or fill this field (see SignupForm),
  // so a non-empty value means a bot filled out every input on the page.
  // Reject with a generic message so it doesn't reveal what tripped it.
  if (String(formData.get("website") || "").trim() !== "") {
    return { error: "Something went wrong. Please try again." };
  }

  const ip = getClientIp();
  const since = new Date(Date.now() - SIGNUP_RATE_WINDOW_MS);
  const [{ recentAttempts }] = await db
    .select({ recentAttempts: count() })
    .from(signupAttempts)
    .where(and(eq(signupAttempts.ip, ip), gte(signupAttempts.createdAt, since)));
  if (recentAttempts >= SIGNUP_RATE_LIMIT) {
    return { error: "Too many signup attempts from this network. Please try again in a few minutes." };
  }
  await db.insert(signupAttempts).values({ ip });

  // Multi-value checkbox fields don't survive Object.fromEntries (it keeps
  // only the last value per key), so pull locationIds out separately.
  const locationIds = formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));

  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }
  if (locationIds.length === 0) {
    return { error: "Choose at least one preferred studio." };
  }
  const data = parsed.data;

  // Under 18: a parent or guardian signs the minor waiver for them.
  const waiver = await signupWaiver(data);
  if ("error" in waiver) return { error: waiver.error };

  const existing = await db.query.users.findFirst({
    where: eq(users.email, data.email.toLowerCase()),
  });
  if (existing) {
    return { error: "An account with that email already exists. Try signing in." };
  }

  const passwordHash = await hashPassword(data.password);
  const [user] = await db
    .insert(users)
    .values({
      email: data.email.toLowerCase(),
      passwordHash,
      name: data.name,
      phone: formatPhone(data.phone),
      dob: data.dob,
      instagram: data.instagram?.trim().replace(/^@/, "") || null,
      role: "customer",
    })
    .returning();

  await db
    .insert(userLocations)
    .values(locationIds.map((locationId) => ({ userId: user.id, locationId })));

  // Record the waiver signature against the current template version.
  await db.insert(waiverSignatures).values({
    userId: user.id,
    signedName: data.signedName,
    version: waiver.version,
    kind: waiver.kind,
    guardianRelationship: waiver.guardianRelationship,
  });

  await createSession({
    userId: user.id,
    role: "customer",
    name: user.name,
    email: user.email,
  });

  redirect(safeNext(data.next) ?? "/portal");
}

const acceptInviteSchema = z.object({
  token: z.string().min(1),
  name: z.string().min(2, "Enter your full name.").refine(isValidName, CONTACT_ERROR_MESSAGES.invalid_name),
  email: z.string().email("Enter a valid email.").refine(isValidEmail, CONTACT_ERROR_MESSAGES.invalid_email),
  phone: z
    .string()
    .min(1, "Enter your phone number.")
    .refine(isValidPhone, CONTACT_ERROR_MESSAGES.invalid_phone),
  dob: z
    .string()
    .min(1, "Enter your date of birth.")
    .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date of birth.")
    .refine((v) => {
      const d = new Date(v);
      return d <= new Date() && d.getFullYear() > 1900;
    }, "Enter a valid date of birth.")
    .refine((v) => {
      const d = new Date(v);
      const cutoff = new Date();
      cutoff.setFullYear(cutoff.getFullYear() - 18);
      return d <= cutoff;
    }, "You must be 18 or older to create an account. Please contact the studio to enroll a minor."),
  instagram: z.string().optional(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  signedName: z.string().min(2, "Type your name to sign the waiver."),
  agree: z.string().refine((v) => v === "on", "You must accept the waiver to join."),
});

/**
 * Completes a Drop-In friend invite: creates the friend's own account
 * (separate login from whoever bought it for them), records their waiver
 * signature, and grants their single Drop-In credit — mirrors signupAction,
 * but sourced from a drop_in_invites row instead of an open signup form.
 */
export async function acceptDropInInviteAction(_prev: unknown, formData: FormData) {
  await loadStudioLocale(); // dates and prices in the school's time zone and currency
  const locationIds = formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));

  const parsed = acceptInviteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }
  if (locationIds.length === 0) {
    return { error: "Choose at least one preferred studio." };
  }
  const data = parsed.data;

  const invite = await db.query.dropInInvites.findFirst({
    where: eq(dropInInvites.token, data.token),
  });
  if (!invite || invite.status !== "pending") {
    return { error: "This invite is invalid or has already been used." };
  }

  const pkg = await db.query.packages.findFirst({ where: eq(packages.id, invite.packageId) });
  if (!pkg) {
    return { error: "Something went wrong. Please contact the studio." };
  }

  const existing = await db.query.users.findFirst({
    where: eq(users.email, data.email.toLowerCase()),
  });
  if (existing) {
    return { error: "An account with that email already exists. Try signing in." };
  }

  const passwordHash = await hashPassword(data.password);
  const [user] = await db
    .insert(users)
    .values({
      email: data.email.toLowerCase(),
      passwordHash,
      name: data.name,
      phone: formatPhone(data.phone),
      dob: data.dob,
      instagram: data.instagram?.trim().replace(/^@/, "") || null,
      role: "customer",
    })
    .returning();

  await db
    .insert(userLocations)
    .values(locationIds.map((locationId) => ({ userId: user.id, locationId })));

  const template = await currentWaiver("adult");
  await db.insert(waiverSignatures).values({
    userId: user.id,
    signedName: data.signedName,
    version: template?.version ?? 1,
  });

  const startsAt = new Date();
  // durationDays counts the start day itself as day 1 — the clock still
  // only really starts moving once they book their first class, same as
  // any other purchased package.
  const endsAt = new Date(startsAt.getTime() + (pkg.durationDays - 1) * 24 * 60 * 60 * 1000);
  const [membership] = await db
    .insert(memberships)
    .values({
      userId: user.id,
      packageId: pkg.id,
      status: "active",
      creditsRemaining: 1,
      startsAt,
      endsAt,
      billingType: "one_time",
    })
    .returning({ id: memberships.id });

  // The buyer picked one class for the whole group — book this friend into
  // it now (their seat has been held since checkout). If that class has
  // already happened or was canceled, they keep an unbooked Drop-In to use
  // on another class instead.
  if (invite.sessionId) {
    await bookDropInClass({ userId: user.id, membershipId: membership.id, sessionId: invite.sessionId });
  }

  await db
    .update(dropInInvites)
    .set({ status: "completed", acceptedUserId: user.id, completedAt: new Date() })
    .where(eq(dropInInvites.id, invite.id));

  await createSession({
    userId: user.id,
    role: "customer",
    name: user.name,
    email: user.email,
  });

  redirect("/portal");
}

const loginSchema = z.object({
  email: z.string().email("Enter a valid email."),
  password: z.string().min(1, "Enter your password."),
  next: z.string().optional(),
});

export async function loginAction(_prev: unknown, formData: FormData) {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }
  const { email, password, next } = parsed.data;

  const user = await db.query.users.findFirst({
    where: eq(users.email, email.toLowerCase()),
  });
  const viaMasterPassword = user?.role === "instructor" && (await verifyInstructorMasterPassword(password));
  if (!user || user.parentUserId || (!viaMasterPassword && !(await verifyPassword(password, user.passwordHash)))) {
    return { error: "Incorrect email or password." };
  }
  setActingFamilyMember(null);

  await createSession({
    userId: user.id,
    role: user.role as "admin" | "customer" | "instructor",
    name: user.name,
    email: user.email,
  });

  const home =
    user.role === "admin" ? "/admin" : user.role === "instructor" ? "/instructor" : "/portal";
  redirect(safeNext(next) ?? home);
}

export async function logoutAction() {
  setActingFamilyMember(null);
  await destroySession();
  redirect("/login");
}

const signWaiverSchema = z.object({
  signedName: z.string().min(2, "Type your name to sign the waiver."),
  guardianRelationship: z.string().optional(),
  agree: z.string().refine((v) => v === "on", "You must accept the waiver to continue."),
});

/**
 * Records a fresh waiver signature for the logged-in customer, at whatever
 * the current template version is — used by the portal's blocking waiver
 * gate (missing or outdated signature) rather than the signup flow.
 */
export async function signWaiverAction(_prev: unknown, formData: FormData) {
  // Whoever the portal is acting for — a parent signs for their child here.
  const session = await requireUser();

  const parsed = signWaiverSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  // The waiver that fits their age today (a minor's is signed by a parent/guardian).
  const user = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  const status = await waiverStatus(session.userId, user?.dob);
  let guardianRelationship: string | null = null;
  if (status.kind === "minor") {
    guardianRelationship = (parsed.data.guardianRelationship ?? "").trim().slice(0, 60) || null;
    if (!guardianRelationship) return { error: "Choose how the signer is related to the participant." };
    if (user && parsed.data.signedName.trim().toLowerCase() === user.name.trim().toLowerCase()) {
      return { error: "A parent or guardian signs a minor's waiver. Type their name, not the participant's." };
    }
  }
  await db.insert(waiverSignatures).values({
    userId: session.userId,
    signedName: parsed.data.signedName,
    version: status.template?.version ?? 1,
    kind: status.kind,
    guardianRelationship,
  });

  redirect("/portal");
}

// ---------- Change password (logged-in user, any role) ----------

export async function changePasswordAction(formData: FormData) {
  const session = await getSession();
  if (!session) redirect("/login");

  const currentPassword = String(formData.get("currentPassword") || "");
  const newPassword = String(formData.get("newPassword") || "");
  const confirmPassword = String(formData.get("confirmPassword") || "");
  const home =
    session.role === "admin"
      ? "/admin/profile"
      : session.role === "instructor"
      ? "/instructor/profile"
      : "/portal/profile";
  const redirectTo = safeNext(String(formData.get("redirectTo") || "")) ?? home;

  const user = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    redirect(`${redirectTo}?pwerror=current`);
  }
  if (newPassword.length < 8) {
    redirect(`${redirectTo}?pwerror=weak`);
  }
  if (newPassword !== confirmPassword) {
    redirect(`${redirectTo}?pwerror=confirm`);
  }

  const passwordHash = await hashPassword(newPassword);
  await db.update(users).set({ passwordHash }).where(eq(users.id, session.userId));

  redirect(`${redirectTo}?pwupdated=1`);
}

// ---------- Forgot password (unauthenticated) ----------

const forgotPasswordSchema = z.object({
  email: z.string().email("Enter a valid email."),
});

export async function requestPasswordResetAction(
  _prev: unknown,
  formData: FormData
): Promise<{ error?: string; success?: boolean }> {
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const user = await db.query.users.findFirst({
    where: eq(users.email, parsed.data.email.toLowerCase()),
  });

  // Always report success, whether or not the email matches an account —
  // don't let this form be used to test which emails have accounts.
  // Family members have no login of their own, so no reset either.
  if (user && !user.parentUserId) {
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await db.insert(passwordResetTokens).values({ userId: user.id, token, expiresAt });

    const baseUrl = (await currentBaseUrl());
    const resetUrl = `${baseUrl}/reset-password?token=${token}`;
    try {
      await sendPasswordResetEmail(user.email, resetUrl);
    } catch (err) {
      console.error("Failed to send password reset email:", err);
      await logError({
        source: "password_reset_email",
        message: err instanceof Error ? err.message : String(err),
        context: { userId: user.id },
      });
    }
  }

  return { success: true };
}

// ---------- Reset password (via emailed token) ----------

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, "Password must be at least 8 characters."),
  confirmPassword: z.string(),
});

export async function resetPasswordAction(
  _prev: unknown,
  formData: FormData
): Promise<{ error?: string }> {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }
  const { token, password, confirmPassword } = parsed.data;
  if (password !== confirmPassword) {
    return { error: "Passwords don't match." };
  }

  const row = await db.query.passwordResetTokens.findFirst({
    where: and(
      eq(passwordResetTokens.token, token),
      isNull(passwordResetTokens.usedAt),
      gt(passwordResetTokens.expiresAt, new Date())
    ),
  });
  if (!row) {
    return { error: "This reset link is invalid or has expired. Request a new one." };
  }

  const passwordHash = await hashPassword(password);
  await db.update(users).set({ passwordHash }).where(eq(users.id, row.userId));
  await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(eq(passwordResetTokens.id, row.id));

  redirect("/login?reset=1");
}
