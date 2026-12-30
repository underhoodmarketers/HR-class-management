import Link from "next/link";
import { and, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { classSessions, instructorPayouts, locations, users } from "@/db/schema";
import { requireAdmin } from "@/lib/guards";
import { markInstructorPayout } from "@/app/actions/admin";
import {
  formatDay,
  formatTime,
  formatMoney,
  fromStudioTime,
  studioDateKey,
  shiftMonthKey,
  monthLabel,
} from "@/lib/utils";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

type GroupBy = "instructor" | "location";

function buildUrl(base: Record<string, string | undefined>, overrides: Record<string, string>) {
  const params = new URLSearchParams(
    Object.entries({ ...base, ...overrides }).filter(([, v]) => v) as [string, string][]
  );
  return `/admin/instructor-pay?${params.toString()}`;
}

export default async function InstructorPayPage({
  searchParams,
}: {
  searchParams: { month?: string; saved?: string; view?: string; id?: string };
}) {
  await requireAdmin();
  // Pay per class held, from Settings.
  const RATE_CENTS = (await getSettings()).instructorRateCents;

  const now = new Date();
  const todayKey = studioDateKey(now);
  // Always the real current month — there's no more month navigation, and
  // an old bookmarked/stale ?month= from before that was removed must not
  // keep pinning the page to some past month.
  const monthKey = todayKey.slice(0, 7);
  const monthStart = fromStudioTime(`${monthKey}-01T00:00`);
  const monthEnd = fromStudioTime(`${shiftMonthKey(monthKey, 1)}-01T00:00`);
  const groupBy: GroupBy = searchParams.view === "location" ? "location" : "instructor";
  // Strip any leftover ?month= from links this page generates, so it
  // doesn't linger in the URL bar either.
  const cleanSearchParams = { ...searchParams, month: undefined };

  const [instructors, allLocations, sessions, payouts] = await Promise.all([
    db.query.users.findMany({
      where: eq(users.role, "instructor"),
      orderBy: (u, { asc }) => [asc(u.name)],
    }),
    db.query.locations.findMany({
      orderBy: (l, { asc }) => [asc(l.name)],
    }),
    db.query.classSessions.findMany({
      where: and(gte(classSessions.startsAt, monthStart), lt(classSessions.startsAt, monthEnd)),
      with: { classType: true, location: true },
      orderBy: [classSessions.startsAt],
    }),
    db.query.instructorPayouts.findMany({
      where: eq(instructorPayouts.month, monthKey),
    }),
  ]);

  const payoutByInstructor = new Map(payouts.map((p) => [p.instructorId, p]));
  // An instructor's own rate overrides the school default.
  const rateFor = (instructor: { payRateCents: number | null }) => instructor.payRateCents ?? RATE_CENTS;

  // A session belongs to an instructor if their account is directly
  // assigned, or — for older/manually-entered classes — the free-text
  // instructor label matches their name (no linked account was set).
  const sessionsFor = (instructor: (typeof instructors)[number]) =>
    sessions.filter(
      (s) =>
        s.assignedInstructorId === instructor.id ||
        (!s.assignedInstructorId && s.instructor?.trim().toLowerCase() === instructor.name.trim().toLowerCase())
    );

  const rows = instructors
    .map((instructor) => {
      const mySessions = sessionsFor(instructor).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
      // Only classes that have actually happened count toward pay — a
      // scheduled-but-not-yet-run class isn't "completed" yet.
      const completedCount = mySessions.filter((s) => !s.canceled && s.startsAt < now).length;
      const rateCents = rateFor(instructor);
      const totalCents = completedCount * rateCents;
      const payout = payoutByInstructor.get(instructor.id);
      return { instructor, sessions: mySessions, completedCount, rateCents, totalCents, payout };
    })
    .filter((r) => r.sessions.length > 0);

  const grandTotalCents = rows.reduce((sum, r) => sum + r.totalCents, 0);

  const activeInstructorId = searchParams.id ? Number(searchParams.id) : rows[0]?.instructor.id;
  const activeRow = rows.find((r) => r.instructor.id === activeInstructorId) ?? rows[0];

  // Full pay history for the selected instructor — every month they've
  // ever had a completed class, not just the one currently on screen —
  // so "Total" and "all months due/paid" don't require clicking through
  // each month one at a time.
  type MonthHistory = {
    monthKey: string;
    completedCount: number;
    totalCents: number;
    status: "due" | "paid";
    comments: string | null;
    sessions: {
      id: number;
      startsAt: Date;
      canceled: boolean;
      classType: { name: string };
      location: { name: string };
    }[];
  };
  let history: MonthHistory[] = [];
  let lifetimeTotalCents = 0;
  let lifetimePaidCents = 0;

  if (groupBy === "instructor" && activeRow) {
    const [allSessionsRaw, allPayoutsForInstructor] = await Promise.all([
      db.query.classSessions.findMany({
        where: lt(classSessions.startsAt, now),
        with: { classType: true, location: true },
      }),
      db.query.instructorPayouts.findMany({
        where: eq(instructorPayouts.instructorId, activeRow.instructor.id),
      }),
    ]);

    const mine = allSessionsRaw.filter(
      (s) =>
        s.assignedInstructorId === activeRow.instructor.id ||
        (!s.assignedInstructorId &&
          s.instructor?.trim().toLowerCase() === activeRow.instructor.name.trim().toLowerCase())
    );

    const sessionsByMonth = new Map<string, typeof mine>();
    for (const s of mine) {
      const mk = studioDateKey(s.startsAt).slice(0, 7);
      const arr = sessionsByMonth.get(mk);
      if (arr) arr.push(s);
      else sessionsByMonth.set(mk, [s]);
    }
    const payoutByMonth = new Map(allPayoutsForInstructor.map((p) => [p.month, p]));

    history = Array.from(sessionsByMonth.entries())
      .map(([mk, monthSessions]) => {
        const sorted = monthSessions.slice().sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
        const completedCount = sorted.filter((s) => !s.canceled).length;
        return {
          monthKey: mk,
          completedCount,
          totalCents: completedCount * activeRow.rateCents,
          status: (payoutByMonth.get(mk)?.status === "paid" ? "paid" : "due") as "due" | "paid",
          comments: payoutByMonth.get(mk)?.comments ?? null,
          sessions: sorted,
        };
      })
      .sort((a, b) => (a.monthKey < b.monthKey ? 1 : -1));

    lifetimeTotalCents = history.reduce((sum, m) => sum + m.totalCents, 0);
    lifetimePaidCents = history
      .filter((m) => m.status === "paid")
      .reduce((sum, m) => sum + m.totalCents, 0);
  }

  // Same per-instructor pay data, just regrouped so each studio shows who
  // taught there and what's owed to them for those classes specifically —
  // due/paid is still tracked per instructor per month (not per studio), so
  // marking paid from here affects that instructor's whole month either way.
  const locationGroups = allLocations
    .map((location) => {
      const entries = rows
        .map((r) => ({
          ...r,
          sessions: r.sessions.filter((s) => s.locationId === location.id),
        }))
        .map((r) => ({
          ...r,
          completedCount: r.sessions.filter((s) => !s.canceled && s.startsAt < now).length,
        }))
        .filter((r) => r.sessions.length > 0);
      const locationTotalCents = entries.reduce((sum, e) => sum + e.completedCount * e.rateCents, 0);
      return { location, entries, locationTotalCents };
    })
    .filter((g) => g.entries.length > 0);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-600">Instructor pay</h1>
          <p className="text-sm text-ink/50">Classes taught, computed from class assignments.</p>
        </div>
        <Link href="/admin/instructors" className="text-sm text-magenta">← Instructors</Link>
      </div>

      {searchParams.saved ? (
        <div className="rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep">
          Saved.
        </div>
      ) : null}

      <h2 className="font-600">{monthLabel(monthKey)}</h2>

      <div className="card p-5">
        <p className="text-sm text-ink/50">Total owed this month</p>
        <p className="mt-1 font-display text-3xl font-600 text-magenta">{formatMoney(grandTotalCents)}</p>
      </div>

      <div className="flex gap-1.5 border-b border-ink/5 pb-3">
        {(["instructor", "location"] as const).map((v) => (
          <Link
            key={v}
            href={buildUrl(cleanSearchParams, { view: v === "location" ? "location" : "", id: "" })}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              groupBy === v ? "bg-magenta text-white" : "bg-blush/40 text-ink/60 hover:bg-blush"
            }`}
          >
            By {v === "instructor" ? "instructor" : "studio"}
          </Link>
        ))}
      </div>

      {groupBy === "instructor" ? (
        rows.length === 0 || !activeRow ? (
          <div className="card p-8 text-center text-ink/40">No classes assigned this month.</div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {rows.map((r) => (
                <Link
                  key={r.instructor.id}
                  href={buildUrl(cleanSearchParams, { id: String(r.instructor.id) })}
                  className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                    r.instructor.id === activeRow.instructor.id
                      ? "bg-magenta text-white"
                      : "bg-blush/40 text-ink/60 hover:bg-blush"
                  }`}
                >
                  {r.instructor.name}{" "}
                  <span className={r.instructor.id === activeRow.instructor.id ? "text-white/80" : "text-ink/40"}>
                    ({formatMoney(r.totalCents)})
                  </span>
                </Link>
              ))}
            </div>
            <InstructorPayCard
              rateCents={activeRow.rateCents}
              instructorId={activeRow.instructor.id}
              name={activeRow.instructor.name}
              sessions={activeRow.sessions}
              completedCount={activeRow.completedCount}
              totalCents={activeRow.totalCents}
              payout={activeRow.payout}
              monthKey={monthKey}
              now={now}
              showLocation
              returnTo={buildUrl(cleanSearchParams, {})}
            />
            <InstructorHistory
              rateCents={activeRow.rateCents}
              name={activeRow.instructor.name}
              history={history}
              lifetimeTotalCents={lifetimeTotalCents}
              lifetimePaidCents={lifetimePaidCents}
              instructorId={activeRow.instructor.id}
              returnTo={buildUrl(cleanSearchParams, {})}
              currentMonthKey={monthKey}
            />
          </>
        )
      ) : locationGroups.length === 0 ? (
        <div className="card p-8 text-center text-ink/40">No classes assigned this month.</div>
      ) : (
        (() => {
          const selectedId = searchParams.id ? Number(searchParams.id) : locationGroups[0].location.id;
          const active = locationGroups.find((g) => g.location.id === selectedId) ?? locationGroups[0];
          return (
            <>
              <div className="flex flex-wrap gap-1.5">
                {locationGroups.map((g) => (
                  <Link
                    key={g.location.id}
                    href={buildUrl(cleanSearchParams, { view: "location", id: String(g.location.id) })}
                    className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                      g.location.id === active.location.id
                        ? "bg-magenta text-white"
                        : "bg-blush/40 text-ink/60 hover:bg-blush"
                    }`}
                  >
                    {g.location.name}{" "}
                    <span className={g.location.id === active.location.id ? "text-white/80" : "text-ink/40"}>
                      ({formatMoney(g.locationTotalCents)})
                    </span>
                  </Link>
                ))}
              </div>
              <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h3 className="font-display text-lg font-600">{active.location.name}</h3>
                  <p className="text-sm text-ink/50">{formatMoney(active.locationTotalCents)}</p>
                </div>
                {active.entries.map(({ instructor, sessions: mySessions, completedCount, rateCents, totalCents, payout }) => (
                  <InstructorPayCard
                    rateCents={rateCents}
                    key={instructor.id}
                    instructorId={instructor.id}
                    name={instructor.name}
                    sessions={mySessions}
                    completedCount={completedCount}
                    totalCents={totalCents}
                    payout={payout}
                    monthKey={monthKey}
                    now={now}
                    showLocation={false}
                  />
                ))}
              </div>
            </>
          );
        })()
      )}
    </div>
  );
}

function InstructorPayCard({
  rateCents,
  instructorId,
  name,
  sessions,
  completedCount,
  totalCents,
  payout,
  monthKey,
  now,
  showLocation,
  returnTo,
}: {
  rateCents: number;
  instructorId: number;
  name: string;
  sessions: {
    id: number;
    startsAt: Date;
    canceled: boolean;
    classType: { name: string };
    location: { name: string };
  }[];
  completedCount: number;
  totalCents: number;
  payout?: { status: string; comments: string | null };
  monthKey: string;
  now: Date;
  showLocation: boolean;
  returnTo?: string;
}) {
  const status = payout?.status ?? "due";
  return (
    <div className="card p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-600">{name}</p>
          <p className="text-sm text-ink/50">
            {completedCount} class{completedCount === 1 ? "" : "es"} · {formatMoney(totalCents)}
          </p>
        </div>
        <span
          className={`badge ${
            status === "paid" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
          }`}
        >
          {status === "paid" ? "Paid" : "Due"}
        </span>
      </div>

      <ul className="divide-y divide-ink/5 text-sm">
        {sessions.map((s) => (
          <li key={s.id} className="flex items-center justify-between py-2">
            <span>{showLocation ? `${s.classType.name} · ${s.location.name}` : s.classType.name}</span>
            <span className="flex items-center gap-3 text-ink/50">
              {formatDay(s.startsAt)} {formatTime(s.startsAt)}
              {s.canceled ? (
                <span className="badge bg-blush text-magenta-deep">Canceled</span>
              ) : s.startsAt >= now ? (
                <span className="badge bg-blush/60 text-ink/50">Upcoming</span>
              ) : (
                <span className="text-xs text-ink/40">{formatMoney(rateCents)}</span>
              )}
            </span>
          </li>
        ))}
      </ul>

      <form action={markInstructorPayout} className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink/5 pt-4">
        <input type="hidden" name="instructorId" value={instructorId} />
        <input type="hidden" name="month" value={monthKey} />
        {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
        <input
          name="comments"
          defaultValue={payout?.comments ?? ""}
          placeholder="Comments (optional)"
          className="input flex-1 min-w-[160px] py-1.5 text-sm"
        />
        <button type="submit" name="status" value="due" className="btn-subtle px-3 py-1.5 text-xs">
          Mark due
        </button>
        <button type="submit" name="status" value="paid" className="btn-primary px-3 py-1.5 text-xs">
          Mark paid
        </button>
      </form>
    </div>
  );
}

function InstructorHistory({
  rateCents,
  name,
  history,
  lifetimeTotalCents,
  lifetimePaidCents,
  instructorId,
  returnTo,
  currentMonthKey,
}: {
  rateCents: number;
  name: string;
  history: {
    monthKey: string;
    completedCount: number;
    totalCents: number;
    status: "due" | "paid";
    comments: string | null;
    sessions: {
      id: number;
      startsAt: Date;
      canceled: boolean;
      classType: { name: string };
      location: { name: string };
    }[];
  }[];
  lifetimeTotalCents: number;
  lifetimePaidCents: number;
  instructorId: number;
  returnTo: string;
  currentMonthKey: string;
}) {
  const lifetimeDueCents = lifetimeTotalCents - lifetimePaidCents;
  return (
    <div className="card space-y-5 p-6">
      <div>
        <h3 className="font-600">{name} — all months</h3>
        <p className="text-sm text-ink/50">Every month with a completed class, across all time.</p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-blush/30 p-3">
          <p className="text-xs text-ink/50">Lifetime total</p>
          <p className="mt-1 font-display text-xl font-600">{formatMoney(lifetimeTotalCents)}</p>
        </div>
        <div className="rounded-xl bg-emerald-50 p-3">
          <p className="text-xs text-ink/50">Paid</p>
          <p className="mt-1 font-display text-xl font-600 text-emerald-700">{formatMoney(lifetimePaidCents)}</p>
        </div>
        <div className="rounded-xl bg-amber-50 p-3">
          <p className="text-xs text-ink/50">Due</p>
          <p className="mt-1 font-display text-xl font-600 text-amber-700">{formatMoney(lifetimeDueCents)}</p>
        </div>
      </div>

      {history.length === 0 ? (
        <p className="text-sm text-ink/40">No completed classes yet.</p>
      ) : (
        <div className="divide-y divide-ink/5 text-sm">
          {history.map((m) => (
            <details key={m.monthKey} className="group py-2.5">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                <div>
                  <span className="mr-1.5 inline-block text-ink/30 transition-transform group-open:rotate-90">
                    ›
                  </span>
                  <span className="font-500">{monthLabel(m.monthKey)}</span>
                  <span className="ml-2 text-ink/50">
                    {m.completedCount} class{m.completedCount === 1 ? "" : "es"} · {formatMoney(m.totalCents)}
                  </span>
                  {m.monthKey === currentMonthKey ? (
                    <span className="ml-2 text-xs text-ink/30">(viewing above)</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`badge ${
                      m.status === "paid" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {m.status === "paid" ? "Paid" : "Due"}
                  </span>
                  <form action={markInstructorPayout}>
                    <input type="hidden" name="instructorId" value={instructorId} />
                    <input type="hidden" name="month" value={m.monthKey} />
                    <input type="hidden" name="comments" value={m.comments ?? ""} />
                    <input type="hidden" name="returnTo" value={returnTo} />
                    <button
                      type="submit"
                      name="status"
                      value={m.status === "paid" ? "due" : "paid"}
                      className={
                        m.status === "paid" ? "btn-subtle px-3 py-1 text-xs" : "btn-primary px-3 py-1 text-xs"
                      }
                    >
                      {m.status === "paid" ? "Mark due" : "Mark paid"}
                    </button>
                  </form>
                </div>
              </summary>
              <ul className="mt-2 space-y-1.5 border-l border-ink/10 pl-4">
                {m.sessions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between text-ink/70">
                    <span>
                      {s.classType.name} · {s.location.name}
                    </span>
                    <span className="flex items-center gap-3 text-ink/50">
                      {formatDay(s.startsAt)} {formatTime(s.startsAt)}
                      {s.canceled ? (
                        <span className="badge bg-blush text-magenta-deep">Canceled</span>
                      ) : (
                        <span className="text-xs text-ink/40">{formatMoney(rateCents)}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
