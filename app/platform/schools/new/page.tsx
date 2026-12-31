import { requirePlatformAdmin } from "@/lib/platformAuth";
import { platformCreateSchool } from "@/app/actions/platform";
import { platformHosts } from "@/lib/tenant";
import PlatformShell, { Banner } from "@/components/platform/PlatformShell";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  name: "Give the school a name.",
  slug: "The short name can use lowercase letters, numbers and dashes, starting with a letter (e.g. starlight-ballet).",
  domain: "One of those web addresses doesn't look right (e.g. portal.school.com).",
};

export default async function NewSchool({ searchParams }: { searchParams: { error?: string; msg?: string } }) {
  const session = await requirePlatformAdmin();
  const platform = platformHosts()[0];
  const error = searchParams.error ? (searchParams.error === "custom" ? searchParams.msg ?? "Something went wrong." : errors[searchParams.error]) : null;
  return (
    <PlatformShell email={session.email}>
      <div className="mx-auto max-w-lg">
        <h1 className="font-display text-3xl font-600">Add a school</h1>
        <p className="mb-6 text-sm text-ink/50">
          Creates the school with its own separate data. You&apos;ll get a private setup link for its owner, who then sets
          up their name, colours, admin login, first studio and payments.
        </p>
        {error ? <Banner tone="error" text={error} /> : null}
        <form action={platformCreateSchool} className="space-y-4 rounded-2xl bg-white p-6 shadow-card">
          <div>
            <label className="label">School name</label>
            <input name="name" required placeholder="Starlight Ballet School" className="input" />
          </div>
          <div>
            <label className="label">Short name</label>
            <input name="slug" required pattern="[a-z][a-z0-9-]{1,40}" placeholder="starlight" className="input" />
            <p className="mt-1 text-xs text-ink/40">
              Lowercase, no spaces. Can&apos;t be changed later.
              {platform ? ` Their address will also be <short name>.${platform}.` : ""}
            </p>
          </div>
          <div>
            <label className="label">Their own web address (optional)</label>
            <input name="domains" placeholder="portal.starlightballet.com" className="input" />
            <p className="mt-1 text-xs text-ink/40">Add it in Vercel → Domains too, and have the school point it at Vercel.</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink/70">
            <input type="checkbox" name="listed" defaultChecked /> Show in the school finder
          </label>
          <SubmitButton className="btn-primary w-full">Create school</SubmitButton>
        </form>
      </div>
    </PlatformShell>
  );
}
