import { addFamilyMember, updateFamilyMember } from "@/app/actions/family";
import WaiverSignBlock, { type WaiverText } from "./WaiverSignBlock";

const familyErrors: Record<string, string> = {
  name: "Enter the child's full name.",
  dob: "Enter a valid date of birth.",
  adult: "Family members are for children under 18. Anyone 18 or older signs up with their own account.",
  studio: "Choose at least one preferred studio.",
  waiver: "Please sign the waiver: your name, your relationship, and tick the box.",
  signer: "The parent or guardian signs. Type your name, not the child's.",
  no_waiver: "The studio hasn't set up its minor waiver yet. Please contact the studio.",
  too_many: "You've reached the limit of family members. Please contact the studio.",
  duplicate: "That child is already on your account.",
};

function StudioChecks({ studios, selected }: { studios: { id: number; name: string }[]; selected: number[] }) {
  return (
    <div className="flex flex-wrap gap-3 rounded-xl border border-ink/10 p-3">
      {studios.map((s) => (
        <label key={s.id} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="locationIds" value={s.id} defaultChecked={selected.includes(s.id)} />
          {s.name}
        </label>
      ))}
    </div>
  );
}

/** Profile → Family: a parent's children, and adding another (with the minor waiver). */
export default function FamilyCard({
  members,
  studios,
  minorWaiver,
  error,
  notice,
}: {
  members: { id: number; name: string; dob: string | null; locationIds: number[] }[];
  studios: { id: number; name: string }[];
  minorWaiver: WaiverText | null;
  error?: string;
  notice?: string;
}) {
  return (
    <div id="family" className="card space-y-5 p-6">
      <div>
        <h2 className="text-lg font-700">Family</h2>
        <p className="text-sm text-ink/50">
          Add your children (under 18) to book and pay for their classes from your account. Pick who you&apos;re
          booking for at the top of any page. Emails about them come to you.
        </p>
      </div>

      {error && familyErrors[error] ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{familyErrors[error]}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl border border-magenta/20 bg-blush/40 px-3 py-2 text-sm text-magenta-deep">
          {notice === "added" ? "Added! Choose them under “Booking for” at the top to buy a package or book a class." : "Saved."}
        </p>
      ) : null}

      {members.length > 0 ? (
        <ul className="space-y-3">
          {members.map((m) => (
            <li key={m.id}>
              <details className="rounded-xl border border-ink/10 p-3">
                <summary className="cursor-pointer text-sm font-semibold">
                  {m.name} <span className="font-400 text-ink/40">· edit</span>
                </summary>
                <form action={updateFamilyMember} className="mt-3 space-y-3">
                  <input type="hidden" name="id" value={m.id} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label">Full name</label>
                      <input name="name" defaultValue={m.name} required className="input" />
                    </div>
                    <div>
                      <label className="label">Date of birth</label>
                      <input name="dob" type="date" defaultValue={m.dob ?? ""} required className="input" />
                    </div>
                  </div>
                  <div>
                    <label className="label">Preferred studio(s)</label>
                    <StudioChecks studios={studios} selected={m.locationIds} />
                  </div>
                  <button className="btn-subtle w-full">Save</button>
                </form>
              </details>
            </li>
          ))}
        </ul>
      ) : null}

      {minorWaiver ? (
        <details className="rounded-xl border border-dashed border-magenta/30 p-3" open={members.length === 0 || !!error}>
          <summary className="cursor-pointer text-sm font-semibold text-magenta">+ Add a child</summary>
          <form action={addFamilyMember} className="mt-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Child&apos;s full name</label>
                <input name="name" required className="input" />
              </div>
              <div>
                <label className="label">Date of birth</label>
                <input name="dob" type="date" required className="input" />
              </div>
            </div>
            <div>
              <label className="label">Preferred studio(s)</label>
              <StudioChecks studios={studios} selected={[]} />
            </div>
            <WaiverSignBlock waiver={minorWaiver} minor />
            <button className="btn-primary w-full">Add child</button>
          </form>
        </details>
      ) : (
        <p className="text-sm text-ink/50">Adding children isn&apos;t available yet. Please contact the studio.</p>
      )}
    </div>
  );
}
