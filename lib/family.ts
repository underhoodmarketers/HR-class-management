import "server-only";
import crypto from "crypto";
import { cookies } from "next/headers";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";

/**
 * Family members are children a parent adds from their own portal. Each is
 * a real customer row (own packages, bookings, waiver, attendance), linked
 * by users.parentUserId, with no login of its own: its email is a
 * placeholder on the reserved .invalid domain, so it can never receive mail
 * or be used to sign in. The parent switches "who they're booking for" in
 * the portal (a cookie naming the child, checked against parentUserId on
 * every request), and emails about the child go to the parent.
 */
export const FAMILY_EMAIL_DOMAIN = "family.invalid";
export const FAMILY_COOKIE = "family_member";

export function isFamilyEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith(`@${FAMILY_EMAIL_DOMAIN}`);
}

export function newFamilyEmail(parentId: number): string {
  return `member-${parentId}-${crypto.randomBytes(6).toString("hex")}@${FAMILY_EMAIL_DOMAIN}`;
}

/** A parent's children, oldest first. */
export async function familyMembersOf(parentId: number) {
  return db.query.users.findMany({
    where: and(eq(users.parentUserId, parentId), eq(users.role, "customer")),
    orderBy: [asc(users.createdAt)],
  });
}

/** The child the logged-in parent is currently acting for, if any (validated). */
export async function actingFamilyMember(parentId: number) {
  const raw = cookies().get(FAMILY_COOKIE)?.value;
  const id = Number(raw);
  if (!raw || !Number.isInteger(id) || id <= 0) return null;
  const child = await db.query.users.findFirst({
    where: and(eq(users.id, id), eq(users.parentUserId, parentId), eq(users.role, "customer")),
  });
  return child ?? null;
}

export function setActingFamilyMember(childId: number | null) {
  if (childId === null) {
    cookies().delete(FAMILY_COOKIE);
    return;
  }
  cookies().set(FAMILY_COOKIE, String(childId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

/**
 * Swaps family placeholder addresses for their parent's real email (and
 * drops duplicates), so every email about a child reaches the parent.
 */
export async function deliverableAddresses(addresses: string[]): Promise<string[]> {
  const family = addresses.filter(isFamilyEmail).map((a) => a.toLowerCase());
  if (family.length === 0) return addresses;
  const kids = await db.query.users.findMany({
    where: inArray(users.email, family),
    columns: { email: true, parentUserId: true },
  });
  const parentIds = [...new Set(kids.map((k) => k.parentUserId).filter((x): x is number => !!x))];
  const parents = parentIds.length
    ? await db.query.users.findMany({ where: inArray(users.id, parentIds), columns: { id: true, email: true } })
    : [];
  const parentEmail = new Map(parents.map((p) => [p.id, p.email]));
  const kidTo = new Map(kids.map((k) => [k.email.toLowerCase(), k.parentUserId ? parentEmail.get(k.parentUserId) : undefined]));
  const out = addresses
    .map((a) => (isFamilyEmail(a) ? kidTo.get(a.toLowerCase()) : a))
    .filter((a): a is string => !!a && !isFamilyEmail(a));
  return [...new Set(out)];
}

/** What to show staff as a customer's email: a child's is their parent's. */
export function displayEmail(user: { email: string }, parent?: { email: string } | null): string {
  if (!isFamilyEmail(user.email)) return user.email;
  return parent ? `${parent.email} (parent)` : "via parent";
}
