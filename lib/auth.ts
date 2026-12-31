import "server-only";
import crypto from "crypto";
import { cookies, headers } from "next/headers";
import bcrypt from "bcryptjs";
import { signToken, verifyToken, SESSION_COOKIE, type SessionPayload } from "./jwt";
import { loadStudioLocale } from "./settings";
import { currentSchool, isHomeSchool } from "./tenant";

export type { SessionPayload };

/** Best-effort client IP from Vercel's forwarding headers — for rate
 * limiting only, not a security boundary (a determined bot can spoof it). */
export function getClientIp(): string {
  const h = headers();
  const forwardedFor = h.get("x-forwarded-for");
  if (forwardedFor) return forwardedFor.split(",")[0].trim();
  return h.get("x-real-ip") ?? "unknown";
}

export async function hashPassword(plain: string) {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string) {
  return bcrypt.compare(plain, hash);
}

/**
 * Lets admin sign in AS any instructor to see their account, without
 * needing to know (or reset) that instructor's own password — a single
 * shared password, set via INSTRUCTOR_MASTER_PASSWORD, works alongside
 * each instructor's own. Constant-time via fixed-length digests, so
 * comparing against an unset/empty master password (or a wrong-length
 * guess) can't be timed to leak anything.
 */
export async function verifyInstructorMasterPassword(plain: string): Promise<boolean> {
  const master = process.env.INSTRUCTOR_MASTER_PASSWORD;
  // Holistic Rhythm's own shortcut — never valid at another school.
  if (!master || !isHomeSchool(await currentSchool())) return false;
  const a = crypto.createHash("sha256").update(plain).digest();
  const b = crypto.createHash("sha256").update(master).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function createSession(payload: SessionPayload) {
  const token = await signToken({ ...payload, school: (await currentSchool()).slug });
  cookies().set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function destroySession() {
  cookies().delete(SESSION_COOKIE);
}

export async function getSession(): Promise<SessionPayload | null> {
  await loadStudioLocale();
  const token = cookies().get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await verifyToken(token);
  if (!session) return null;
  // A login is only good at the school it was made at — user #5 at one
  // school is a different person from user #5 at another.
  const school = await currentSchool();
  const tokenSchool = session.school ?? "holistic-rhythm";
  if (tokenSchool !== school.slug) return null;
  return session;
}
