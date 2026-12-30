import "server-only";
import { redirect } from "next/navigation";
import { getSession, type SessionPayload } from "./auth";
import { loadStudioLocale } from "./settings";

export async function requireUser(): Promise<SessionPayload> {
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
