import { updateWaiver } from "@/app/actions/admin";
import { getSettings } from "@/lib/settings";
import { currentWaiver, starterMinorWaiver } from "@/lib/waiver";

export const dynamic = "force-dynamic";

export default async function WaiverPage({ searchParams }: { searchParams: { saved?: string } }) {
  const [adult, minor, settings] = await Promise.all([currentWaiver("adult"), currentWaiver("minor"), getSettings()]);
  const minorDraft = starterMinorWaiver(settings.name);

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="font-display text-3xl font-600">Waivers</h1>
        <p className="text-sm text-ink/50">
          Saving creates a new version; existing signatures keep the version they signed, and members
          are asked to sign the new one next time they open their portal.
        </p>
      </div>

      {searchParams.saved ? (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {searchParams.saved === "minor" ? "Minor waiver saved." : "Liability waiver saved."}
        </p>
      ) : null}

      <form action={updateWaiver} className="card space-y-4 p-6">
        <input type="hidden" name="kind" value="adult" />
        <div>
          <h2 className="font-700">Liability waiver (18 and over)</h2>
          <p className="text-xs text-ink/50">Members sign this themselves when they join.</p>
        </div>
        <div>
          <label className="label">Title</label>
          <input name="title" defaultValue={adult?.title ?? `${settings.name} Liability Waiver`} className="input" required />
        </div>
        <div>
          <label className="label">Waiver text</label>
          <textarea name="body" rows={16} defaultValue={adult?.body ?? ""} className="input font-mono text-xs leading-relaxed" required />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs text-ink/40">{adult ? `Current version: v${adult.version}` : "No waiver saved yet"}</span>
          <button className="btn-primary">Save waiver</button>
        </div>
      </form>

      <form action={updateWaiver} className="card space-y-4 p-6">
        <input type="hidden" name="kind" value="minor" />
        <div>
          <h2 className="font-700">Minor waiver (under 18)</h2>
          <p className="text-xs text-ink/50">
            Signed by a parent or legal guardian, who also records their relationship to the child. Used
            at signup, in the portal and when you add a customer, whenever the date of birth is under 18.
          </p>
        </div>
        {!minor ? (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <strong>Not live yet.</strong> Below is a starter draft: review it (ideally with a lawyer) and
            save it. Until you do, under-18s can&apos;t join online.
          </p>
        ) : null}
        <div>
          <label className="label">Title</label>
          <input name="title" defaultValue={minor?.title ?? minorDraft.title} className="input" required />
        </div>
        <div>
          <label className="label">Waiver text</label>
          <textarea name="body" rows={16} defaultValue={minor?.body ?? minorDraft.body} className="input font-mono text-xs leading-relaxed" required />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs text-ink/40">{minor ? `Current version: v${minor.version}` : "Draft, not saved"}</span>
          <button className="btn-primary">{minor ? "Save minor waiver" : "Save & turn on minor waiver"}</button>
        </div>
      </form>
    </div>
  );
}
