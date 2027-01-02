import "server-only";
import { redirect } from "next/navigation";
import { getSession, type SessionPayload } from "./auth";
import { loadStudioLocale } from "./settings";
import { actingFamilyMember } from "./family";

/** The portal's "who is this for": the logged-in person, or a child they're booking for. */
export type PortalSession = SessionPayload & {
  /** The logged-in account (the parent, when acting for a child). */
  accountUserId: number;
  accountName: string;
  /** Set while a parent is acting for one of their children. */
  familyMemberId: number | null;
};

/**
 * For customers, userId/name are whoever the portal is acting for: the
 * logged-in person, or the child they picked in the family switcher.
 * email stays the logged-in person's (receipts and Stripe go to the parent).
 * Use requireAccountHolder for anything about the login itself.
 */
export async function requireUser(): Promise<PortalSession> {
  await loadStudioLocale();
  const session = await getSession();
  if (!session) redirect("/login");
  const base = { ...session, accountUserId: session.userId, accountName: session.name, familyMemberId: null };
  if (session.role !== "customer") return base;
  const child = await actingFamilyMember(session.userId);
  if (!child) return base;
  return { ...base, userId: child.id, name: child.name, familyMemberId: child.id };
}

/** The logged-in person themselves — profile, password and family settings. */
export async function requireAccountHolder(): Promise<SessionPayload> {
  await loadStudioLocale();
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export async function requireAdmin(): Promise<SessionPayload> {
  await loadStudioLocale();
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin") redirect("/portal");
  return session;
}

export async function requireInstructor(): Promise<SessionPayload> {
  await loadStudioLocale();
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "instructor") redirect("/portal");
  return session;
}
