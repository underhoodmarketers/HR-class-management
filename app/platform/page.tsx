import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/platformAuth";
import { allSchoolOverviews } from "@/lib/platform";
import PlatformShell, { ago, Banner, money } from "@/components/platform/PlatformShell";

export const dynamic = "force-dynamic";

export default async function PlatformHome({ searchParams }: { searchParams: { error?: string } }) {
  const session = await requirePlatformAdmin();
  const schools = await allSchoolOverviews();
  const live = schools.filter((s) => s.school.active);
  const sum = (f: (s: (typeof schools)[number]) => number) => live.reduce((a, s) => a + f(s), 0);
  const currencies = [...new Set(live.map((s) => s.currency))];
  const oneCurrency = currencies.length <= 1 ? currencies[0] ?? "USD" : null;

  const tiles = [
    { label: "Schools", value: `${live.length}`, sub: `${schools.length - live.length} suspended · ${live.filter((s) => !s.setUp).length} not set up` },
    { label: "Customers", value: sum((s) => s.customers).toLocaleString("en-US"), sub: `${sum((s) => s.activeMemberships).toLocaleString("en-US")} with an active package` },
    { label: "Classes, next 30 days", value: sum((s) => s.upcomingClasses).toLocaleString("en-US"), sub: `${sum((s) => s.studios)} studios · ${sum((s) => s.instructors)} instructors` },
    {
      label: `Revenue ${new Date().getFullYear()}`,
      value: oneCurrency ? money(sum((s) => s.revenueThisYearCents), oneCurrency) : "Mixed currencies",
      sub: oneCurrency ? `Net ${money(sum((s) => s.revenueThisYearCents - s.expensesThisYearCents), oneCurrency)}` : "See each school",
    },
  ];

  return (
    <PlatformShell email={session.email}>
      {searchParams.error === "missing" ? <Banner tone="error" text="That school doesn't exist." /> : null}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-600">All schools</h1>
          <p className="text-sm text-ink/50">Everything on the platform, live from each school&apos;s own data.</p>
        </div>
        <Link href="/platform/schools/new" className="btn-primary px-5">Add a school</Link>
      </div>

      <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl bg-white p-5 shadow-card">
            <p className="text-xs text-ink/50">{t.label}</p>
            <p className="mt-1 font-display text-2xl font-600">{t.value}</p>
            <p className="mt-1 text-xs text-ink/40">{t.sub}</p>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl bg-white shadow-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b border-ink/10 text-left text-xs uppercase tracking-wide text-ink/40">
              <th className="px-4 py-3">School</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Customers</th>
              <th className="px-4 py-3 text-right">Active packages</th>
              <th className="px-4 py-3 text-right">Classes (30d)</th>
              <th className="px-4 py-3 text-right">Revenue {new Date().getFullYear()}</th>
              <th className="px-4 py-3">Payments</th>
              <th className="px-4 py-3">Last activity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/5">
            {schools.map((s) => (
              <tr key={s.school.id} className={s.school.active ? "" : "opacity-50"}>
                <td className="px-4 py-3">
                  <Link href={`/platform/schools/${s.school.slug}`} className="font-600 hover:underline">
                    {s.displayName}
                  </Link>
                  <p className="text-xs text-ink/40">{s.url.replace(/^https?:\/\//, "")}</p>
                </td>
                <td className="px-4 py-3">
                  {s.error ? (
                    <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-600 text-red-700">Error</span>
                  ) : !s.school.active ? (
                    <span className="rounded-full bg-ink/10 px-2 py-0.5 text-xs font-600">Suspended</span>
                  ) : !s.setUp ? (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-600 text-amber-800">Waiting for setup</span>
                  ) : (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-600 text-emerald-800">Live</span>
                  )}
                  {s.errors7d > 0 ? <p className="mt-1 text-xs text-red-600">{s.errors7d} {s.errors7d === 1 ? "error" : "errors"} this week</p> : null}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{s.customers.toLocaleString("en-US")}</td>
                <td className="px-4 py-3 text-right tabular-nums">{s.activeMemberships.toLocaleString("en-US")}</td>
                <td className="px-4 py-3 text-right tabular-nums">{s.upcomingClasses}</td>
                <td className="px-4 py-3 text-right tabular-nums">{money(s.revenueThisYearCents, s.currency)}</td>
                <td className="px-4 py-3 text-xs text-ink/60">
                  {s.stripeConnected ? "Card ✓" : "No card"}
                  {s.pendingPayments > 0 ? <span className="ml-1 text-amber-700">· {s.pendingPayments} to approve</span> : null}
                </td>
                <td className="px-4 py-3 text-xs text-ink/50">{ago(s.lastActivity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PlatformShell>
  );
}
