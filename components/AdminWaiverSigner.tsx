"use client";

import { useState } from "react";
import { isMinorDobClient } from "./WaiverSignBlock";

const RELATIONSHIPS = ["Mother", "Father", "Legal guardian", "Other"];

/** Date of birth + who signed the waiver, on the admin "New customer" form. */
export default function AdminWaiverSigner({ hasMinorWaiver }: { hasMinorWaiver: boolean }) {
  const [dob, setDob] = useState("");
  const minor = isMinorDobClient(dob);
  return (
    <>
      <div>
        <label className="label">Date of birth</label>
        <input name="dob" type="date" required className="input" value={dob} onChange={(e) => setDob(e.target.value)} />
      </div>
      <div className="rounded-xl border border-ink/10 p-3">
        {minor ? (
          <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Under 18 — a parent or legal guardian signs the{" "}
            {hasMinorWaiver ? "minor waiver" : "waiver (no minor waiver is saved yet, so the regular one is used)"}.
          </p>
        ) : null}
        <div className={minor ? "grid gap-3 sm:grid-cols-[1fr_auto]" : ""}>
          <div>
            <label className="label">{minor ? "Waiver signed by (parent/guardian)" : "Waiver signed by"}</label>
            <input
              name="signedName"
              placeholder={minor ? "Parent or guardian's legal name" : "Customer's legal name"}
              required
              className="input"
            />
          </div>
          {minor ? (
            <div>
              <label className="label">Relationship</label>
              <select name="guardianRelationship" required defaultValue="" className="input">
                <option value="" disabled>Choose…</option>
                {RELATIONSHIPS.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-ink/40">Confirms the waiver was reviewed and signed in person.</p>
      </div>
    </>
  );
}
