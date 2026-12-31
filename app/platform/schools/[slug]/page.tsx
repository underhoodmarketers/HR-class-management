import Link from "next/link";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { requirePlatformAdmin } from "@/lib/platformAuth";
import { schoolBySlug, schoolOverview, schoolRecentActivity, schoolRecentErrors } from "@/lib/platform";
import { isHomeSchool } from "@/lib/tenant";
import { platformNewSetupLink, platformOpenAsAdmin, platformSetActive, platformUpdateSchool } from "@/app/actions/platform";
import PlatformShell, { ago, Banner, money } from "@/components/platform/PlatformShell";
import SetupLink from "@/components/platform/SetupLink";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  name: "Give the school a name.",
  domain: "One of those web addresses doesn't look right (e.g. portal.school.com).",
  already_set_up: "This school already has an admin, so it doesn't need a setup link.",
  suspended: "Reactivate the school first.",
  no_admin: "That admin wasn't found.",
};
const saved: Record<string, string> = {
  "1": "Saved.",
  active: "School reactivated — its address works again.",
  suspended: "School suspended — its address now shows “School not available” and nobody can sign in.",
  link: "New setup link made — the old one no longer works.",
};

export default async function PlatformSchool({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { error?: string; msg?: string; saved?: string; created?: string };
}) {
  const session = await requirePlatformAdmin();
  const school = await schoolBySlug(params.slug);
  if (!school) notFound();
  const [o, activity, errs] = await Promise.all([
    schoolOverview(school),
    schoolRecentActivity(school).catch(() => []),
    schoolRecentErrors(school).catch(() => []),
  ]);
  const home = isHomeSchool(school);
  let flashToken: string | null = null;
  try {
    const flash = JSON.parse(cookies().get("platform_setup_link")?.value ?? "null");
    if (flash?.slug === school.slug && typeof flash.token === "string" && !o.setUp) flashToken = flash.token;
  } catch {
    flashToken = null;
  }
  const banner = searchParams.error
    ? { tone: "error" as const, text: searchParams.error === "custom" ? searchParams.msg ?? "Something went wrong." : errors[searchParams.error] ?? "Something went wrong." }
    : searchParams.created
    ? { tone: "ok" as const, text: `${school.name} created.` }
    : searchParams.saved
    ? { tone: "ok" as const, text: saved[searchParams.saved] ?? "Saved." }
    : null;

  const stats = [
    ["Customers", o.customers.toLocaleString("en-US")],
    ["Active packages", o.activeMemberships.toLocaleString("en-US")],
    ["Instructors", String(o.instructors)],
    ["Studios", String(o.studios)],
    ["Packages on sale", String(o.packages)],
    ["Classes, next 30 days", String(o.upcomingClasses)],
    [`Revenue ${new Date().getFullYear()}`, money(o.revenueThisYearCents, o.currency)],
    [`Net ${new Date().getFullYear()}`, money(o.revenueThisYearCents - o.expensesThisYearCents, o.currency)],
    ["Payments to approve", String(o.pendingPayments)],
    ["Errors, last 7 days", String(o.errors7d)],
  ];

  return (
    <PlatformShell email={session.email}>
      <Link href="/platform" className="text-sm text-ink/50 hover:text-ink">← All schools</Link>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-600">{o.displayName}</h1>
          <p className="text-sm text-ink/50">
            <a href={o.url} target="_blank" rel="noreferrer" className="hover:underline">{o.url.replace(/^https?:\/\//, "")}</a>
            {" · "}
            {school.active ? (o.setUp ? "Live" : "Waiting for setup") : "Suspended"}
            {o.timezone ? ` · ${o.timezone}` : ""} · {o.currency}
            {o.contactEmail ? ` · ${o.contactEmail}` : ""}
          </p>
        </div>
      </div>

      {banner ? <Banner tone={banner.tone} text={banner.text} /> : null}
      <SetupLink baseUrl={o.url} token={flashToken} />
      {o.error ? <Banner tone="error" text={`Couldn't read this school's data: ${o.error}`} /> : null}

      <div className="mb-8 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-white p-4 shadow-card">
            <p className="text-xs text-ink/50">{label}</p>
            <p className="mt-1 text-xl font-600 tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
        <div className="space-y-6">
          <section className="rounded-2xl bg-white p-5 shadow-card">
            <h2 className="mb-3 font-600">Admins</h2>
            {o.admins.length === 0 ? (
              <>
                <p className="text-sm text-ink/50">Nobody has finished setup yet.</p>
                <form action={platformNewSetupLink} className="mt-3">
                  <input type="hidden" name="slug" value={school.slug} />
                  <button className="btn-subtle w-full">Make a new setup link</button>
                </form>
              </>
            ) : (
              <ul className="divide-y divide-ink/5">
                {o.admins.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span>
                      <span className="font-600">{a.name}</span>
                      <span className="block text-xs text-ink/50">{a.email}</span>
                    </span>
                    {school.active ? (
                      <form action={platformOpenAsAdmin}>
                        <input type="hidden" name="slug" value={school.slug} />
                        <input type="hidden" name="userId" value={a.id} />
                        <button className="rounded-full px-3 py-1 text-xs font-600 text-magenta hover:bg-blush" title="Signs you in to this school's admin as this person (logged in their activity)">
                          Open as admin →
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl bg-white p-5 shadow-card">
            <h2 className="mb-3 font-600">Details</h2>
            <form action={platformUpdateSchool} className="space-y-3">
              <input type="hidden" name="slug" value={school.slug} />
              <div>
                <label className="label">Name (in the school finder)</label>
                <input name="name" defaultValue={school.name} required className="input" />
              </div>
              <div>
                <label className="label">Web addresses (one per line)</label>
                <textarea name="domains" defaultValue={school.domains.join("\n")} rows={3} className="input" />
                <p className="mt-1 text-xs text-ink/40">Each also needs adding in Vercel → Domains. Short name: {school.slug}</p>
              </div>
              <label className="flex items-center gap-2 text-sm text-ink/70">
                <input type="checkbox" name="listed" defaultChecked={school.listed} /> Show in the school finder
              </label>
              <button className="btn-subtle w-full">Save details</button>
            </form>
          </section>

          <section className="rounded-2xl bg-white p-5 shadow-card">
            <h2 className="mb-1 font-600">{school.active ? "Suspend school" : "Reactivate school"}</h2>
            {home ? (
              <p className="text-sm text-ink/50">The original school can&apos;t be suspended.</p>
            ) : (
              <>
                <p className="mb-3 text-sm text-ink/50">
                  {school.active
                    ? "Its address will show “not available” and nobody can sign in. Nothing is deleted."
                    : "Turns its address and sign-ins back on, with all its data."}
                </p>
                <form action={platformSetActive}>
                  <input type="hidden" name="slug" value={school.slug} />
                  <input type="hidden" name="active" value={school.active ? "0" : "1"} />
                  <button className={school.active ? "w-full rounded-full px-4 py-2 text-sm font-600 text-red-600 hover:bg-red-50" : "btn-primary w-full"}>
                    {school.active ? "Suspend" : "Reactivate"}
                  </button>
                </form>
              </>
            )}
          </section>
        </div>

        <div className="space-y-6">
          <section className="rounded-2xl bg-white p-5 shadow-card">
            <h2 className="mb-3 font-600">Recent activity</h2>
            {activity.length === 0 ? (
              <p className="text-sm text-ink/50">Nothing yet.</p>
            ) : (
              <ul className="divide-y divide-ink/5 text-sm">
                {activity.map((a) => (
                  <li key={a.id} className="flex justify-between gap-3 py-2">
                    <span>
                      <span className="font-600">{a.actorName}</span>{" "}
                      <span className="text-ink/60">{a.action.replaceAll("_", " ")}</span>
                    </span>
                    <span className="shrink-0 text-xs text-ink/40">{ago(a.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {errs.length > 0 ? (
            <section className="rounded-2xl bg-white p-5 shadow-card">
              <h2 className="mb-3 font-600">Recent errors</h2>
              <ul className="divide-y divide-ink/5 text-sm">
                {errs.map((e) => (
                  <li key={e.id} className="py-2">
                    <span className="font-600">{e.source}</span>{" "}
                    <span className="text-xs text-ink/40">{ago(e.createdAt)}</span>
                    <p className="text-xs text-ink/60">{e.message}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </PlatformShell>
  );
}
