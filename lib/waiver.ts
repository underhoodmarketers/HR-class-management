import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { waiverSignatures, waiverTemplate } from "@/db/schema";

export type WaiverKind = "adult" | "minor";

export const GUARDIAN_RELATIONSHIPS = ["Mother", "Father", "Legal guardian", "Other"] as const;

/** Under 18 on the given day (dob as yyyy-mm-dd). */
export function isMinorDob(dob: string | null | undefined, today = new Date()): boolean {
  if (!dob || !/^\d{4}-\d{2}-\d{2}/.test(dob)) return false;
  const [y, m, d] = dob.slice(0, 10).split("-").map(Number);
  const eighteenth = Date.UTC(y + 18, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return now < eighteenth;
}

export function waiverKindFor(dob: string | null | undefined): WaiverKind {
  return isMinorDob(dob) ? "minor" : "adult";
}

/** The current waiver of one kind, or null if the studio hasn't saved one. */
export async function currentWaiver(kind: WaiverKind) {
  return (
    (await db.query.waiverTemplate.findFirst({
      where: eq(waiverTemplate.kind, kind),
      orderBy: [desc(waiverTemplate.version)],
    })) ?? null
  );
}

/**
 * Which waiver this customer should sign (by age), and whether they still
 * need to: no signature on it yet, or only on an older version. A minor
 * falls back to the regular waiver while no minor waiver is saved.
 */
export async function waiverStatus(userId: number, dob: string | null | undefined) {
  let kind = waiverKindFor(dob);
  let template = await currentWaiver(kind);
  if (kind === "minor" && !template) {
    kind = "adult";
    template = await currentWaiver("adult");
  }
  const latest = await db.query.waiverSignatures.findFirst({
    where: and(eq(waiverSignatures.userId, userId), eq(waiverSignatures.kind, kind)),
    orderBy: [desc(waiverSignatures.version)],
  });
  return { kind, template, needed: !latest || (template ? latest.version < template.version : false) };
}

/** A plain starter minor waiver a studio can edit (not legal advice). */
export function starterMinorWaiver(school: string): { title: string; body: string } {
  return {
    title: `${school} Minor Participant Waiver (Parent/Guardian)`,
    body: `${school.toUpperCase()} — PARENT/GUARDIAN CONSENT, ASSUMPTION OF RISK, AND RELEASE FOR A MINOR

I am the parent or legal guardian of the minor named on this account ("the Participant"), who is under 18. I give permission for the Participant to take part in classes offered by ${school} ("the Studio"), which involve physical activity such as dancing, jumping, stretching and exercise.

1. Assumption of Risk. I understand these activities carry a risk of injury. I confirm the Participant is physically able to take part and has no medical condition that would make it unsafe, and I will tell the Studio about any change.

2. Release. On behalf of myself and the Participant, I release and hold harmless the Studio, its instructors and its host venues from any claims arising from the Participant's participation, except for injury caused by gross negligence, to the fullest extent allowed by law.

3. Medical Consent. If the Participant is injured or ill and I cannot be reached, I authorise the Studio to seek emergency medical treatment for them, and I accept responsibility for its cost.

4. Supervision. I understand the Studio does not provide childcare. I am responsible for the Participant before and after class, and for dropping them off and picking them up on time.

5. Photos and Video. I allow the Studio to use photos or video of the Participant taken in class for promotion, unless I tell the Studio in writing that I do not.

By typing my name and ticking the box below, I confirm I am the Participant's parent or legal guardian, that I have read and understood this waiver, and that I agree to its terms on the Participant's behalf and my own.`,
  };
}
