import "server-only";
import crypto from "crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";

/**
 * A school's copy of the app is "set up" once it has an admin. Until then
 * the /setup page can create one — but only with the SETUP_TOKEN from the
 * copy's environment, so nobody else can claim a freshly deployed copy.
 */
export async function isSetupComplete(): Promise<boolean> {
  const admin = await db.query.users.findFirst({ where: eq(users.role, "admin"), columns: { id: true } });
  return Boolean(admin);
}

/** Constant-time check of the setup link's token. False when SETUP_TOKEN isn't set. */
export function setupTokenOk(token: string | null | undefined): boolean {
  const expected = process.env.SETUP_TOKEN;
  if (!expected || !token) return false;
  const a = crypto.createHash("sha256").update(token).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** A plain starter waiver a school can edit afterwards (not legal advice). */
export function starterWaiver(school: string): { title: string; body: string } {
  return {
    title: `${school} Liability Waiver`,
    body: `${school.toUpperCase()} — ASSUMPTION OF RISK, RELEASE, AND WAIVER OF LIABILITY

I understand that taking part in classes offered by ${school} ("the Studio") involves physical activity, which may include dancing, jumping, stretching and exercise.

1. Assumption of Risk. I take part voluntarily, knowing these activities carry a risk of injury. I confirm I am physically able to take part and have no medical condition that would make it unsafe.

2. Release. In return for being allowed to take part, I release and hold harmless the Studio, its instructors and its host venues from any claims arising from my participation, except for injury caused by gross negligence.

3. Medical Consent. If I am injured, I authorise the Studio to seek emergency medical treatment for me.

4. Photos and Video. I allow the Studio to use photos or video taken in class for promotion, unless I tell the Studio in writing that I do not.

By typing my name and ticking the box below, I confirm I have read and understood this waiver and agree to its terms.`,
  };
}
