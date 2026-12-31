import "server-only";
import crypto from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { registrySql } from "./tenant";

/**
 * Sign-in for the people who run the platform (all schools). Completely
 * separate from school logins: its own table (platform.admins), its own
 * cookie, and tokens signed with a different key — so a school login can
 * never be used here, nor a platform login at a school.
 */
export type PlatformSession = { platformAdminId: number; email: string; kind: "platform" };

const COOKIE = "platform_session";
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
let dummyHash: string | undefined;

function key(purpose: string) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  return crypto.createHash("sha256").update(`${purpose}:${secret}`).digest();
}

export async function getPlatformSession(): Promise<PlatformSession | null> {
  const token = cookies().get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key("platform-session"));
    if (payload.kind !== "platform" || typeof payload.platformAdminId !== "number") return null;
    // Still an admin? (Removing the row signs them out everywhere.)
    const [row] = await registrySql()`select id from platform.admins where id = ${payload.platformAdminId} and password_hash is not null`;
    if (!row) return null;
    return payload as unknown as PlatformSession;
  } catch {
    return null;
  }
}

export async function requirePlatformAdmin(): Promise<PlatformSession> {
  const session = await getPlatformSession();
  if (!session) redirect("/platform/login");
  return session;
}

async function startSession(admin: { id: number; email: string }) {
  const token = await new SignJWT({ platformAdminId: admin.id, email: admin.email, kind: "platform" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(key("platform-session"));
  cookies().set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
}

export function endPlatformSession() {
  cookies().delete(COOKIE);
}

type AdminRow = {
  id: number;
  email: string;
  password_hash: string | null;
  failed_attempts: number;
  locked_until: Date | null;
};

/** Email + password sign-in, locked for 15 minutes after 5 wrong tries. */
export async function platformSignIn(email: string, password: string): Promise<"ok" | "invalid" | "locked"> {
  const sql = registrySql();
  const [admin] = await sql<AdminRow[]>`
    select id, email, password_hash, failed_attempts, locked_until
    from platform.admins where lower(email) = ${email.trim().toLowerCase()}`;
  // Same work whether or not the account exists, so timing doesn't tell.
  const hash = admin?.password_hash ?? (dummyHash ??= bcrypt.hashSync("not-a-real-password", 10));
  if (admin?.locked_until && admin.locked_until > new Date()) return "locked";
  const ok = await bcrypt.compare(password, hash);
  if (!admin || !admin.password_hash || !ok) {
    if (admin) {
      const failed = admin.failed_attempts + 1;
      await sql`
        update platform.admins
        set failed_attempts = ${failed >= MAX_FAILED ? 0 : failed},
            locked_until = ${failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null}
        where id = ${admin.id}`;
      await platformAudit(admin.email, failed >= MAX_FAILED ? "sign_in_locked" : "sign_in_failed", null, {});
    }
    return "invalid";
  }
  await sql`update platform.admins set failed_attempts = 0, locked_until = null, last_login_at = now() where id = ${admin.id}`;
  await platformAudit(admin.email, "sign_in", null, {});
  await startSession(admin);
  return "ok";
}

const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

/** The account a "set your password" link is for, if the link is still good. */
export async function adminForSetupToken(token: string): Promise<{ id: number; email: string } | null> {
  if (!token) return null;
  const [row] = await registrySql()<{ id: number; email: string }[]>`
    select id, email from platform.admins
    where setup_token_hash = ${hashToken(token)} and setup_expires_at > now()`;
  return row ?? null;
}

/** Sets the password from a one-time link, then signs them in. */
export async function setPlatformPassword(token: string, password: string): Promise<boolean> {
  const admin = await adminForSetupToken(token);
  if (!admin) return false;
  const hash = await bcrypt.hash(password, 12);
  await registrySql()`
    update platform.admins
    set password_hash = ${hash}, setup_token_hash = null, setup_expires_at = null, failed_attempts = 0, locked_until = null
    where id = ${admin.id}`;
  await platformAudit(admin.email, "set_password", null, {});
  await startSession(admin);
  return true;
}

export async function platformAudit(adminEmail: string, action: string, schoolSlug: string | null, details: Record<string, unknown>) {
  const sql = registrySql();
  await sql`
    insert into platform.audit_logs (admin_email, action, school_slug, details)
    values (${adminEmail}, ${action}, ${schoolSlug}, ${sql.json(details as never)})`;
}

// ---------- "Open as admin" hand-off to a school's own address ----------

/** A 2-minute, single-purpose pass that signs the platform owner in as a school's admin. */
export async function makeEnterToken(schoolSlug: string, userId: number, adminEmail: string): Promise<string> {
  return new SignJWT({ kind: "platform-enter", school: schoolSlug, userId, by: adminEmail })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("2m")
    .setJti(crypto.randomUUID())
    .sign(key("platform-enter"));
}

export async function readEnterToken(token: string): Promise<{ school: string; userId: number; by: string; jti: string } | null> {
  try {
    const { payload } = await jwtVerify(token, key("platform-enter"));
    if (payload.kind !== "platform-enter" || typeof payload.userId !== "number" || typeof payload.school !== "string" || !payload.jti) {
      return null;
    }
    return { school: payload.school, userId: payload.userId, by: String(payload.by ?? ""), jti: payload.jti };
  } catch {
    return null;
  }
}

/** Marks an "open as admin" pass used, so a copied link can't be replayed. True the first time only. */
export async function useEnterToken(jti: string): Promise<boolean> {
  const sql = registrySql();
  const rows = await sql`
    insert into platform.audit_logs (admin_email, action, details)
    select 'system', 'enter_token_used', ${sql.json({ jti } as never)}
    where not exists (
      select 1 from platform.audit_logs where action = 'enter_token_used' and details->>'jti' = ${jti}
    )
    returning id`;
  return rows.length === 1;
}
