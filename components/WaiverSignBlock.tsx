"use client";

export type WaiverText = { title: string; body: string };

/** Age check the browser can do (the server checks again). */
export function isMinorDobClient(dob: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
  const [y, m, d] = dob.split("-").map(Number);
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) < Date.UTC(y + 18, m - 1, d);
}

const RELATIONSHIPS = ["Mother", "Father", "Legal guardian", "Other"];

/**
 * The waiver text plus signature fields. For a minor, a parent or guardian
 * signs: their name and how they're related to the participant.
 */
export default function WaiverSignBlock({
  waiver,
  minor,
  autoFocus,
}: {
  waiver: WaiverText;
  minor: boolean;
  autoFocus?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-magenta/15 bg-blush/40 p-4">
      {minor ? (
        <p className="mb-2 rounded-lg bg-white/70 px-3 py-2 text-xs text-ink/70">
          The participant is under 18, so a <strong>parent or legal guardian</strong> must read and sign this waiver.
        </p>
      ) : null}
      <p className="mb-1 text-sm font-700 text-magenta-deep">{waiver.title}</p>
      <div className="max-h-40 overflow-y-auto whitespace-pre-line pr-2 text-xs leading-relaxed text-ink/70">
        {waiver.body}
      </div>
      {minor ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <label className="label" htmlFor="signedName">Parent/guardian: type your name to sign</label>
            <input id="signedName" name="signedName" placeholder="Parent or guardian's legal name" className="input" required autoFocus={autoFocus} />
          </div>
          <div>
            <label className="label" htmlFor="guardianRelationship">Relationship</label>
            <select id="guardianRelationship" name="guardianRelationship" className="input" required defaultValue="">
              <option value="" disabled>Choose…</option>
              {RELATIONSHIPS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <label className="label" htmlFor="signedName">Type your name to sign</label>
          <input id="signedName" name="signedName" placeholder="Your legal name" className="input" required autoFocus={autoFocus} />
        </div>
      )}
      <label className="mt-3 flex items-start gap-2 text-sm text-ink/70">
        <input type="checkbox" name="agree" className="mt-0.5 h-4 w-4 accent-magenta" required />
        {minor
          ? "I am the participant's parent or legal guardian, and I have read and agree to the waiver above on their behalf."
          : "I have read and agree to the liability waiver above."}
      </label>
    </div>
  );
}
