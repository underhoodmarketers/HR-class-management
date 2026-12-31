import Link from "next/link";
import { requireAdmin } from "@/lib/guards";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { locations } from "@/db/schema";
import {
  addLocationExpense,
  addSharedExpense,
  deleteLocationExpense,
  addLocationRevenue,
  deleteLocationRevenue,
} from "@/app/actions/admin";
import ConfirmDeleteButton from "@/components/ConfirmDeleteButton";
import { formatDay, formatMoney } from "@/lib/utils";
import { getLocationLedgers, getCarryOverInto, studioYear, type CarryOverRow } from "@/lib/financeLedger";

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  invalid: "Fill in a date, description, and an amount greater than $0.",
  no_studios: "There are no active studios to split this expense across.",
};

type SortField = "date" | "type" | "description" | "amount";
const SORT_LABELS: Record<SortField, string> = {
  date: "Date",
  type: "Type",
  description: "Description",
  amount: "Amount",
};

function buildUrl(base: Record<string, string | undefined>, overrides: Record<string, string>) {
  const params = new URLSearchParams(
    Object.entries({ ...base, ...overrides }).filter(([, v]) => v) as [string, string][]
  );
  return `/admin/location-finances?${params.toString()}`;
}

export default async function LocationFinancesPage({
  searchParams,
}: {
  searchParams: {
    loc?: string;
    sort?: string;
    dir?: string;
    type?: string;
    q?: string;
    saved?: string;
    error?: string;
    year?: string;
  };
}) {
  await requireAdmin();

  const banner =
    searchParams.error && errorMessages[searchParams.error]
      ? { tone: "error" as const, text: errorMessages[searchParams.error] }
      : searchParams.saved
      ? { tone: "ok" as const, text: "Saved." }
      : null;

  // Each calendar year (studio time) starts fresh. Money paid in one year
  // for classes taken in the next is shown as a carry-over, not income twice.
  const currentYear = studioYear(new Date());
  const year = Number(searchParams.year) >= 2000 && Number(searchParams.year) <= 2100 ? Number(searchParams.year) : currentYear;

  const [allRows, activeStudios, carryIn, carryOut] = await Promise.all([
    getLocationLedgers(),
    db
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(and(eq(locations.active, true), isNull(locations.archivedAt)))
      .orderBy(locations.id),
    getCarryOverInto(year),
    getCarryOverInto(year + 1),
  ]);

  const dataYears = new Set(allRows.flatMap((r) => r.ledger.map((row) => studioYear(row.date))));
  dataYears.add(currentYear);
  const intoNextYear = year === currentYear ? carryOut : await getCarryOverInto(currentYear + 1);
  if ([...intoNextYear.values()].some((l) => l.length > 0)) dataYears.add(currentYear + 1);
  const years = [...dataYears].sort((a, b) => a - b);

  // This year's ledger per studio; carry-over entries stay listed but aren't counted.
  // A studio with no entries at all isn't in the ledger yet — add an empty
  // one for every open studio so a new studio gets its tab right away.
  const ledgerStudioIds = new Set(allRows.map((r) => r.location.id));
  const studioRows = [
    ...allRows,
    ...activeStudios
      .filter((s) => !ledgerStudioIds.has(s.id))
      .map((s) => ({
        location: s as (typeof allRows)[number]["location"],
        ledger: [] as (typeof allRows)[number]["ledger"],
        totalRevenueCents: 0,
        totalExpenseCents: 0,
        netCents: 0,
      })),
  ];
  const rows = studioRows
    .map((r) => {
      const ledger = r.ledger.filter((row) => studioYear(row.date) === year);
      const totalRevenueCents = ledger.filter((x) => x.type === "Revenue" && !x.carryOver).reduce((a, x) => a + x.amountCents, 0);
      const totalExpenseCents = -ledger.filter((x) => x.type === "Expense").reduce((a, x) => a + x.amountCents, 0);
      return { ...r, ledger, totalRevenueCents, totalExpenseCents, netCents: totalRevenueCents - totalExpenseCents };
    })
    // Every open studio gets a tab — even a brand-new one with nothing yet,
    // so its first expense or revenue can be entered. Archived studios
    // only appear for years they have entries in.
    .filter(
      (r) =>
        r.ledger.length > 0 ||
        (carryIn.get(r.location.id)?.length ?? 0) > 0 ||
        activeStudios.some((s) => s.id === r.location.id)
    );

  // What each headline figure is made of, shown on hover.
  const yearRows = rows.flatMap((r) => r.ledger.map((row) => ({ ...row, studio: r.location.name })));
  const countedRevenue = yearRows.filter((x) => x.type === "Revenue" && !x.carryOver);
  const groupSum = <T,>(items: T[], key: (t: T) => string, cents: (t: T) => number) => {
    const m = new Map<string, { cents: number; n: number }>();
    for (const it of items) {
      const k = key(it);
      const cur = m.get(k) ?? { cents: 0, n: 0 };
      m.set(k, { cents: cur.cents + cents(it), n: cur.n + 1 });
    }
    return [...m.entries()].sort((a, b) => b[1].cents - a[1].cents);
  };
  const revenueBySource = groupSum(countedRevenue, (x) => x.source ?? "Other", (x) => x.amountCents);
  const revenueByStudio = rows.map((r) => [r.location.name, r.totalRevenueCents] as const).filter(([, c]) => c !== 0);
  const expenseByCategory = groupSum(
    yearRows.filter((x) => x.type === "Expense"),
    (x) => x.category ?? "Other",
    (x) => -x.amountCents
  );
  const carriedInManual = yearRows.filter((x) => x.carryOver).reduce((a, x) => a + x.amountCents, 0);

  const sumCarry = (m: Map<number, CarryOverRow[]>, loc?: number) =>
    [...m.entries()].filter(([l]) => loc === undefined || l === loc).flatMap(([, list]) => list).reduce((a, c) => a + c.valueCents, 0);
  const manualCarryIn = (loc?: number) =>
    rows
      .filter((r) => loc === undefined || r.location.id === loc)
      .flatMap((r) => r.ledger.filter((x) => x.carryOver))
      .reduce((a, x) => a + x.amountCents, 0);
  const carriedInTotal = sumCarry(carryIn) + manualCarryIn();
  const carryingOutTotal = year <= currentYear ? sumCarry(carryOut) : 0;

  const grandRevenue = rows.reduce((sum, r) => sum + r.totalRevenueCents, 0);
  const grandExpense = rows.reduce((sum, r) => sum + r.totalExpenseCents, 0);

  const activeLocationId = searchParams.loc ? Number(searchParams.loc) : rows[0]?.location.id;
  const active = rows.find((r) => r.location.id === activeLocationId) ?? rows[0];

  // "all" | "revenue" | "expense" (any category) | "expense:<Category>" (one
  // specific category, e.g. "expense:Studio" or "expense:Instructor").
  const typeFilter = searchParams.type ?? "all";
  const q = (searchParams.q ?? "").trim().toLowerCase();
  const sortField: SortField = (["date", "type", "description", "amount"].includes(searchParams.sort ?? "")
    ? searchParams.sort
    : "date") as SortField;
  // Defaults to latest-first; only explicit ?dir=asc switches it.
  const sortDir: "asc" | "desc" = searchParams.dir === "asc" ? "asc" : "desc";

  // Only the categories actually present for this studio, so the buttons
  // never offer a filter that would just show "nothing matches."
  const expenseCategories = active
    ? [...new Set(active.ledger.filter((r) => r.type === "Expense" && r.category).map((r) => r.category as string))].sort(
        (a, b) => {
          const priority = (c: string) => (c === "Studio" ? 0 : c === "Instructor" ? 1 : 2);
          const diff = priority(a) - priority(b);
          return diff !== 0 ? diff : a.localeCompare(b);
        }
      )
    : [];

  const filteredLedger = active
    ? active.ledger
        .filter((row) => {
          if (typeFilter === "all") return true;
          if (typeFilter === "revenue") return row.type === "Revenue";
          if (typeFilter === "expense") return row.type === "Expense";
          if (typeFilter.startsWith("expense:")) {
            return row.type === "Expense" && row.category === typeFilter.slice("expense:".length);
          }
          return true;
        })
        .filter((row) => !q || row.description.toLowerCase().includes(q))
        .sort((a, b) => {
          let cmp = 0;
          if (sortField === "date") cmp = a.date.getTime() - b.date.getTime();
          else if (sortField === "type") cmp = a.type.localeCompare(b.type);
          else if (sortField === "description") cmp = a.description.localeCompare(b.description);
          else cmp = a.amountCents - b.amountCents;
          return sortDir === "asc" ? cmp : -cmp;
        })
    : [];

  const filteredTotalCents = filteredLedger.filter((r) => !r.carryOver).reduce((sum, r) => sum + r.amountCents, 0);
  const filtersActive = typeFilter !== "all" || q.length > 0;

  const baseParams = { year: String(year), loc: String(activeLocationId ?? ""), sort: sortField, dir: sortDir, type: typeFilter, q: searchParams.q };
  // Sent with every add/delete so the action can bring the admin back to
  // this same studio tab and filters, not the default first studio.
  const returnTo = buildUrl(baseParams, {});

  // Every manual expense category used at any studio, offered as
  // suggestions on the shared-expense form (still free text).
  const knownExpenseCategories = [
    ...new Set(
      rows.flatMap((r) => r.ledger.filter((row) => row.expenseId && row.category).map((row) => row.category as string))
    ),
  ].sort((a, b) => a.localeCompare(b));

  function SortHeader({ field, label, className }: { field: SortField; label: string; className?: string }) {
    const isActive = sortField === field;
    const nextDir = isActive && sortDir === "asc" ? "desc" : "asc";
    return (
      <Link
        href={buildUrl(baseParams, { sort: field, dir: nextDir })}
        className={`flex items-center gap-1 hover:text-magenta-deep ${className ?? ""}`}
      >
        {label}
        {isActive ? <span className="text-magenta">{sortDir === "asc" ? "↑" : "↓"}</span> : null}
      </Link>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-600">Revenue &amp; expenses</h1>
          <p className="text-sm text-ink/50">
            By studio, {year === currentYear ? `${year} so far` : String(year)}. Each year starts fresh; money paid in one
            year for classes in the next is shown as a carry-over.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <a href={`/admin/location-finances/export?year=${year}`} className="btn-subtle">
            Export CSV
          </a>
          <Link href="/admin" className="text-sm text-magenta">← Dashboard</Link>
        </div>
      </div>

      {banner ? (
        <div
          className={
            banner.tone === "error"
              ? "rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
              : "rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep"
          }
        >
          {banner.text}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {years.map((y) => (
          <Link
            key={y}
            href={buildUrl({}, { year: String(y) })}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              y === year ? "bg-ink text-white" : "bg-white text-ink/60 shadow-card hover:bg-blush"
            }`}
          >
            {y}
          </Link>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <HoverCard
          label={`Revenue ${year}`}
          value={formatMoney(grandRevenue)}
          valueClass="text-magenta"
          sections={[
            {
              title: "By source",
              lines: revenueBySource.map(([k, v]) => ({ label: k, cents: v.cents })),
            },
            { title: "By studio", lines: revenueByStudio.map(([k, c]) => ({ label: k, cents: c })) },
            ...(carriedInManual > 0
              ? [
                  {
                    title: "Not counted",
                    lines: [{ label: `Carried in from ${year - 1}`, cents: carriedInManual, muted: true }],
                  },
                ]
              : []),
          ]}
          totalLabel={`Revenue ${year}`}
          totalCents={grandRevenue}
          footnote="Card payments count at list price; Zelle and other manual payments at the amount approved."
        />
        <HoverCard
          label={`Expenses ${year}`}
          value={formatMoney(grandExpense)}
          valueClass="text-magenta"
          sections={[
            {
              title: "By category",
              lines: expenseByCategory.map(([k, v]) => ({
                label: k === "Instructor" ? "Instructor pay (from classes held)" : k,
                cents: v.cents,
              })),
            },
          ]}
          totalLabel={`Expenses ${year}`}
          totalCents={grandExpense}
        />
        <HoverCard
          label={`Net ${year}`}
          value={formatMoney(grandRevenue - grandExpense)}
          valueClass={grandRevenue - grandExpense < 0 ? "text-red-600" : "text-emerald-600"}
          sections={[
            {
              title: "Calculation",
              lines: [
                { label: `Revenue ${year}`, cents: grandRevenue },
                { label: `− Expenses ${year}`, cents: -grandExpense },
              ],
            },
          ]}
          totalLabel={`Net ${year}`}
          totalCents={grandRevenue - grandExpense}
          alignRight
        />
      </div>

      {carriedInTotal > 0 || carryingOutTotal > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="card p-5">
            <p className="text-sm text-ink/50">Carried in from {year - 1}</p>
            <p className="mt-1 font-display text-2xl font-600">{formatMoney(carriedInTotal)}</p>
            <p className="mt-1 text-xs text-ink/40">
              Paid in {year - 1} for classes in {year}. Not counted in {year} revenue.
            </p>
          </div>
          {year <= currentYear ? (
            <div className="card p-5">
              <p className="text-sm text-ink/50">Carrying into {year + 1}</p>
              <p className="mt-1 font-display text-2xl font-600">{formatMoney(carryingOutTotal)}</p>
              <p className="mt-1 text-xs text-ink/40">
                Part of {year} revenue already paid for classes still to come in {year + 1}
                {year === currentYear ? ", as of today" : ""}.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {activeStudios.length > 0 ? (
        <form action={addSharedExpense} className="card p-5">
          <input type="hidden" name="returnTo" value={returnTo} />
          <div className="mb-3">
            <p className="font-600">Shared expense — all studios</p>
            <p className="text-sm text-ink/50">
              For a bill that covers every studio (insurance, software, shared ads…). Enter the full amount
              once — it&apos;s split evenly across {activeStudios.map((l) => l.name).join(", ")} under the
              category you choose.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label">Date</label>
              <input type="date" name="date" required className="input py-1.5 text-sm" />
            </div>
            <div>
              <label className="label" title="If this pays for classes in a later year, it's counted in that year">
                Classes start (optional)
              </label>
              <input type="date" name="classesStart" className="input py-1.5 text-sm" />
            </div>
            <div>
              <label className="label">Category</label>
              <input
                name="category"
                list="shared-expense-categories"
                defaultValue="Insurance"
                placeholder="Insurance, Software…"
                required
                className="input py-1.5 text-sm"
              />
              <datalist id="shared-expense-categories">
                {knownExpenseCategories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="w-32">
              <label className="label">Total amount</label>
              <input type="number" name="amount" step="0.01" min="0.01" required className="input py-1.5 text-sm" />
            </div>
            <div className="flex-1 min-w-[160px]">
              <label className="label">Note</label>
              <input name="comment" placeholder="Vendor, period…" className="input py-1.5 text-sm" />
            </div>
            <button type="submit" className="btn-subtle px-4 py-1.5 text-sm">
              Add shared expense (split {activeStudios.length} ways)
            </button>
          </div>
        </form>
      ) : null}

      {rows.length === 0 ? (
        <div className="card p-8 text-center text-ink/40">No activity yet.</div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 border-b border-ink/5 pb-3">
            {rows.map((r) => (
              <Link
                key={r.location.id}
                href={buildUrl(baseParams, { loc: String(r.location.id), sort: "date", dir: "desc", type: "all", q: "" })}
                className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                  r.location.id === active?.location.id
                    ? "bg-magenta text-white"
                    : "bg-blush/40 text-ink/60 hover:bg-blush"
                }`}
              >
                {r.location.name}{" "}
                <span className={r.location.id === active?.location.id ? "text-white/80" : "text-ink/40"}>
                  ({formatMoney(r.netCents)})
                </span>
              </Link>
            ))}
          </div>

          {active ? (
            <div className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/5 p-5">
                <p className="font-600">{active.location.name}</p>
                <span className={active.netCents < 0 ? "text-red-600" : "text-emerald-600"}>
                  Net <span className="font-600">{formatMoney(active.netCents)}</span>
                </span>
              </div>

              <form
                method="GET"
                className="flex flex-wrap items-center gap-3 border-b border-ink/5 p-5"
              >
                <input type="hidden" name="loc" value={activeLocationId} />
                <input type="hidden" name="sort" value={sortField} />
                <input type="hidden" name="dir" value={sortDir} />
                <input
                  name="q"
                  defaultValue={searchParams.q ?? ""}
                  placeholder="Search description…"
                  className="input min-w-[200px] flex-1 py-1.5 text-sm"
                />
                <div className="flex flex-wrap gap-1.5">
                  {(["all", "revenue", "expense"] as const).map((t) => (
                    <Link
                      key={t}
                      href={buildUrl(baseParams, { type: t })}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                        typeFilter === t ? "bg-magenta text-white" : "bg-blush/40 text-ink/60 hover:bg-blush"
                      }`}
                    >
                      {t === "all" ? "All" : t === "revenue" ? "Revenue" : "All expense"}
                    </Link>
                  ))}
                  {expenseCategories.map((cat) => {
                    const value = `expense:${cat}`;
                    return (
                      <Link
                        key={cat}
                        href={buildUrl(baseParams, { type: value })}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                          typeFilter === value ? "bg-magenta text-white" : "bg-blush/40 text-ink/60 hover:bg-blush"
                        }`}
                      >
                        {cat} expense
                      </Link>
                    );
                  })}
                </div>
                <button type="submit" className="btn-subtle px-4 py-1.5 text-sm">
                  Filter
                </button>
                {filtersActive ? (
                  <Link href={buildUrl(baseParams, { type: "all", q: "" })} className="text-xs font-semibold text-magenta hover:underline">
                    Clear
                  </Link>
                ) : null}
              </form>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-blush/50 text-left text-xs uppercase tracking-wide text-ink/50">
                    <tr>
                      <th className="px-5 py-2.5 font-semibold"><SortHeader field="date" label="Date" /></th>
                      <th className="px-5 py-2.5 font-semibold"><SortHeader field="type" label="Type" /></th>
                      <th className="px-5 py-2.5 font-semibold"><SortHeader field="description" label="Description" /></th>
                      <th className="px-5 py-2.5 text-right font-semibold"><SortHeader field="amount" label="Amount" className="justify-end" /></th>
                      <th className="px-5 py-2.5 font-semibold"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink/5">
                    {filteredLedger.map((row, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap px-5 py-2 text-ink/60">{formatDay(row.date)}</td>
                        <td className="px-5 py-2">
                          <span
                            className={`badge ${
                              row.type === "Revenue" ? "bg-emerald-100 text-emerald-700" : "bg-blush text-magenta-deep"
                            }`}
                          >
                            {row.type}
                          </span>
                          {row.category ? <span className="ml-1.5 text-xs text-ink/40">{row.category}</span> : null}
                          {row.carryOver ? (
                            <span className="badge ml-1.5 bg-amber-100 text-amber-800" title={`Paid in ${year - 1}; not counted in ${year}`}>
                              Carried in
                            </span>
                          ) : null}
                        </td>
                        <td className="px-5 py-2 text-ink/70">
                          {row.customerId ? (
                            <Link
                              href={`/admin/customers/${row.customerId}`}
                              className="hover:text-magenta-deep hover:underline"
                            >
                              {row.description}
                            </Link>
                          ) : (
                            row.description
                          )}
                        </td>
                        <td
                          className={`whitespace-nowrap px-5 py-2 text-right font-medium ${
                            row.carryOver ? "text-ink/35 line-through" : row.amountCents < 0 ? "text-red-600" : "text-emerald-600"
                          }`}
                        >
                          {row.amountCents < 0 ? "-" : ""}
                          {formatMoney(Math.abs(row.amountCents))}
                        </td>
                        <td className="px-5 py-2 text-right">
                          {row.expenseId ? (
                            <ConfirmDeleteButton
                              id={row.expenseId}
                              action={deleteLocationExpense}
                              extraFields={{ returnTo }}
                              confirmText={
                                row.sharedAcross
                                  ? `Delete this ${row.category ?? "shared"} expense from all ${row.sharedAcross} studios (${formatMoney(-row.amountCents)} each)?`
                                  : `Delete this expense (${formatMoney(-row.amountCents)})?`
                              }
                              className="text-xs text-red-600 hover:underline"
                            />
                          ) : row.revenueId ? (
                            <ConfirmDeleteButton
                              id={row.revenueId}
                              action={deleteLocationRevenue}
                              extraFields={{ returnTo }}
                              confirmText={`Delete this revenue entry (${formatMoney(row.amountCents)})?`}
                              className="text-xs text-red-600 hover:underline"
                            />
                          ) : null}
                        </td>
                      </tr>
                    ))}
                    {filteredLedger.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-8 text-center text-ink/40">
                          Nothing matches these filters.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-ink/10 bg-blush/20 font-600">
                      <td className="px-5 py-2.5" colSpan={3}>
                        {filtersActive ? "Total (filtered)" : "Total"}
                      </td>
                      <td
                        className={`whitespace-nowrap px-5 py-2.5 text-right ${
                          filteredTotalCents < 0 ? "text-red-600" : "text-emerald-600"
                        }`}
                      >
                        {filteredTotalCents < 0 ? "-" : ""}
                        {formatMoney(Math.abs(filteredTotalCents))}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <CarryPanel
                title={`Carried in from ${year - 1}`}
                note={`Packages paid for in ${year - 1} with classes left on Jan 1, ${year}. Not counted in ${year} revenue.`}
                rows={carryIn.get(active.location.id) ?? []}
              />
              {year <= currentYear ? (
                <CarryPanel
                  title={`Carrying into ${year + 1}`}
                  note={`Packages paid for in ${year} with classes left on Jan 1, ${year + 1}${year === currentYear ? " (as of today)" : ""}. Already in ${year} revenue.`}
                  rows={carryOut.get(active.location.id) ?? []}
                />
              ) : null}

              <form action={addLocationRevenue} className="flex flex-wrap items-end gap-2 border-t border-ink/5 p-5">
                <input type="hidden" name="returnTo" value={returnTo} />
                <input type="hidden" name="locationId" value={active.location.id} />
                <div>
                  <label className="label">Date</label>
                  <input type="date" name="date" required className="input py-1.5 text-sm" />
                </div>
                <div>
                  <label className="label">Description</label>
                  <input
                    name="customerName"
                    placeholder="Cash payment, ClassPass…"
                    required
                    className="input py-1.5 text-sm"
                  />
                </div>
                <div className="w-28">
                  <label className="label">Amount</label>
                  <input type="number" name="amount" step="0.01" min="0.01" required className="input py-1.5 text-sm" />
                </div>
                <div className="flex-1 min-w-[140px]">
                  <label className="label">Note</label>
                  <input name="comment" className="input py-1.5 text-sm" />
                </div>
                <label className="flex items-center gap-1.5 pb-2 text-xs text-ink/60" title="Paid in an earlier year for classes this year">
                  <input type="checkbox" name="isCarryOver" />
                  Paid last year
                </label>
                <button type="submit" className="btn-primary px-4 py-1.5 text-sm">
                  Add revenue
                </button>
              </form>

              <form action={addLocationExpense} className="flex flex-wrap items-end gap-2 border-t border-ink/5 p-5">
                <input type="hidden" name="returnTo" value={returnTo} />
                <input type="hidden" name="locationId" value={active.location.id} />
                <div>
                  <label className="label">Date</label>
                  <input type="date" name="date" required className="input py-1.5 text-sm" />
                </div>
                <div>
                  <label className="label" title="If this pays for classes in a later year, it's counted in that year">
                    Classes start (optional)
                  </label>
                  <input type="date" name="classesStart" className="input py-1.5 text-sm" />
                </div>
                <div>
                  <label className="label">Category</label>
                  <input name="category" placeholder="Studio, Advertising…" required className="input py-1.5 text-sm" />
                </div>
                <div className="w-28">
                  <label className="label">Amount</label>
                  <input type="number" name="amount" step="0.01" min="0.01" required className="input py-1.5 text-sm" />
                </div>
                <div className="flex-1 min-w-[140px]">
                  <label className="label">Note</label>
                  <input name="comment" className="input py-1.5 text-sm" />
                </div>
                <button type="submit" className="btn-subtle px-4 py-1.5 text-sm">
                  Add expense
                </button>
              </form>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function CarryPanel({ title, note, rows }: { title: string; note: string; rows: CarryOverRow[] }) {
  if (rows.length === 0) return null;
  const total = rows.reduce((a, r) => a + r.valueCents, 0);
  return (
    <details className="border-t border-ink/5 p-5">
      <summary className="flex cursor-pointer items-center justify-between gap-3">
        <span className="font-600">
          {title} <span className="text-sm font-400 text-ink/50">· {rows.length} package{rows.length === 1 ? "" : "s"}</span>
        </span>
        <span className="font-600">{formatMoney(total)}</span>
      </summary>
      <p className="mt-2 text-xs text-ink/50">{note}</p>
      <table className="mt-3 w-full text-sm">
        <tbody className="divide-y divide-ink/5">
          {rows.map((r) => (
            <tr key={`${r.membershipId}`}>
              <td className="py-1.5 pr-3">
                <Link href={`/admin/customers/${r.customerId}`} className="hover:text-magenta-deep hover:underline">
                  {r.customerName}
                </Link>{" "}
                <span className="text-ink/50">— {r.packageName}</span>
              </td>
              <td className="py-1.5 pr-3 text-xs text-ink/50">
                {r.remaining}
                {r.splitAcross > 1 ? ` · split across ${r.splitAcross} studios` : ""}
              </td>
              <td className="whitespace-nowrap py-1.5 text-right font-medium">{formatMoney(r.valueCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

type BreakdownLine = { label: string; cents: number; muted?: boolean };

/** A headline figure that shows how it was calculated on hover (or tap). */
function HoverCard({
  label,
  value,
  valueClass,
  sections,
  totalLabel,
  totalCents,
  footnote,
  alignRight = false,
}: {
  alignRight?: boolean;
  label: string;
  value: string;
  valueClass: string;
  sections: { title: string; lines: BreakdownLine[] }[];
  totalLabel: string;
  totalCents: number;
  footnote?: string;
}) {
  return (
    <div className="group relative card p-5 outline-none" tabIndex={0}>
      <p className="flex items-center gap-1.5 text-sm text-ink/50">
        {label}
        <span className="text-xs text-ink/30" aria-hidden>ⓘ</span>
      </p>
      <p className={`mt-1 font-display text-3xl font-600 ${valueClass}`}>{value}</p>
      <div className={`invisible absolute ${alignRight ? "right-0" : "left-0"} top-full z-30 mt-2 w-[22rem] max-w-[90vw] rounded-2xl border border-ink/10 bg-white p-4 text-sm opacity-0 shadow-card transition group-hover:visible group-hover:opacity-100 group-focus:visible group-focus:opacity-100`}>
        {sections
          .filter((sec) => sec.lines.length > 0)
          .map((sec) => (
            <div key={sec.title} className="mb-3">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink/40">{sec.title}</p>
              <ul className="space-y-0.5">
                {sec.lines.map((l) => (
                  <li key={l.label} className={`flex justify-between gap-4 ${l.muted ? "text-ink/40 line-through" : ""}`}>
                    <span>{l.label}</span>
                    <span className="whitespace-nowrap font-medium">
                      {l.cents < 0 ? "−" : ""}
                      {formatMoney(Math.abs(l.cents))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        <div className="flex justify-between gap-4 border-t border-ink/10 pt-2 font-600">
          <span>= {totalLabel}</span>
          <span>
            {totalCents < 0 ? "−" : ""}
            {formatMoney(Math.abs(totalCents))}
          </span>
        </div>
        {footnote ? <p className="mt-2 text-xs text-ink/40">{footnote}</p> : null}
      </div>
    </div>
  );
}
