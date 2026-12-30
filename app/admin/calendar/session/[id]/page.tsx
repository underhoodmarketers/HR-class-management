import Link from "next/link";
import { notFound } from "next/navigation";
import { and, count, desc, eq, gt, gte } from "drizzle-orm";
import { db } from "@/db";
import { classSessions, memberships, users } from "@/db/schema";
import { formatDay, formatTime, studioDateKey } from "@/lib/utils";
import AddCustomerToClass from "@/components/AddCustomerToClass";
import SessionRosterTabs from "@/components/SessionRosterTabs";
import { getHeldSeatCounts } from "@/lib/dropInClasses";
import { partnerLabel } from "@/lib/partners";
import { enabledPartners } from "@/lib/partnerSettings";

export const dynamic = "force-dynamic";

export default async function SessionDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const sessionId = Number(params.id);
  if (!sessionId) notFound();
  const partnersOn: string[] = await enabledPartners();

  const now = new Date();

  const [session, customers, activeMembershipRows] = await Promise.all([
    db.query.classSessions.findFirst({
      where: eq(classSessions.id, sessionId),
      with: {
        classType: true,
        location: true,
        assignedInstructor: true,
        bookings: { with: { user: true, membership: { with: { package: true } } } },
      },
    }),
    db.query.users.findMany({
      where: eq(users.role, "customer"),
      columns: { id: true, name: true, makeupCredits: true, partnerPlatform: true },
      orderBy: (u, { asc }) => [asc(u.name)],
    }),
    db.query.memberships.findMany({
      where: and(eq(memberships.status, "active"), gt(memberships.endsAt, now)),
      columns: { userId: true, creditsRemaining: true, startsAt: true, endsAt: true },
      with: { package: { columns: { name: true, isDropIn: true } } },
      orderBy: [desc(memberships.endsAt)],
    }),
  ]);

  if (!session) notFound();

  // Latest-ending active membership per customer that covers THIS class's
  // date — mirrors what adminBookClass accepts: a package that hasn't
  // started yet counts for classes on/after its start, and a Drop-In only
  // for a class inside its own window.
  const activeByUser = new Map<number, { creditsRemaining: number | null; isDropIn: boolean }>();
  for (const m of activeMembershipRows) {
    const isDropIn = m.package.isDropIn;
    const coversClass =
      session.startsAt >= m.startsAt && (!isDropIn || session.startsAt <= m.endsAt);
    if (!coversClass) continue;
    if (!activeByUser.has(m.userId)) {
      activeByUser.set(m.userId, {
        creditsRemaining: m.creditsRemaining,
        isDropIn: m.package.isDropIn,
      });
    }
  }
  const creditInfoByUser = new Map(
    customers.map((c) => {
      const active = activeByUser.get(c.id);
      const hasRegularCredit = active
        ? active.creditsRemaining === null || active.creditsRemaining > 0
        : false;
      const hasMakeupCredit = Boolean(active) && !active!.isDropIn && c.makeupCredits > 0;
      return [
        c.id,
        {
          hasCredits: hasRegularCredit || hasMakeupCredit,
          hasRegularCredit,
          hasMakeupCredit,
          makeupCredits: c.makeupCredits,
        },
      ];
    })
  );

  let seriesRemaining = 0;
  if (session.seriesId) {
    const [{ c }] = await db
      .select({ c: count() })
      .from(classSessions)
      .where(
        and(
          eq(classSessions.seriesId, session.seriesId),
          gte(classSessions.startsAt, session.startsAt)
        )
      );
    seriesRemaining = c;
  }

  const activeBookings = session.bookings.filter((b) => b.status === "booked");
  // Spots saved for paid Drop-Ins not booked yet (pending Zelle approval,
  // friends who haven't accepted their invite) — they count toward capacity.
  const heldCount = (await getHeldSeatCounts([session.id])).get(session.id) ?? 0;
  const cancelledBookings = session.bookings.filter((b) => b.status === "canceled");
  const toRosterEntry = (b: (typeof session.bookings)[number]) => ({
    bookingId: b.id,
    userId: b.userId,
    name: b.user.name,
    contact: b.user.phone || b.user.email,
    // A ClassPass/Gympass visit has no package — show the platform instead.
    packageName: b.membership?.package.name ?? (partnerLabel(b.partnerPlatform) ? `${partnerLabel(b.partnerPlatform)} visit` : null),
    signedUpAt: b.createdAt,
    owesCredit: b.fromOwedCredit,
  });
  const roster = activeBookings.map(toRosterEntry);
  const cancelledRoster = cancelledBookings.map(toRosterEntry);
  // Admin can (with confirmation) book someone who's already in this class
  // a second time, so the picker includes everyone, not just who's free.
  const alreadyBookedUserIds = new Set(roster.map((r) => r.userId));

  const durationMin = Math.round(
    (session.endsAt.getTime() - session.startsAt.getTime()) / 60000
  );
  const dayKey = studioDateKey(session.startsAt);

  return (
    <div className="space-y-6">
      <Link
        href={`/admin/calendar?month=${dayKey.slice(0, 7)}&day=${dayKey}#agenda`}
        className="text-sm text-ink/50 hover:text-magenta-deep"
      >
        ← Back to calendar
      </Link>

      <div>
        <h1 className="font-display text-3xl font-600">
          {session.classType.name}
          {session.canceled ? (
            <span className="ml-3 rounded-full bg-ink/10 px-3 py-1 align-middle text-sm font-normal text-ink/50">
              Canceled
            </span>
          ) : null}
          {session.seriesId ? (
            <span className="ml-2 rounded-full bg-blush px-3 py-1 align-middle text-sm font-normal text-magenta-deep">
              Series
            </span>
          ) : null}
        </h1>
        <p className="text-sm text-ink/50">
          {session.location.name} · {formatDay(session.startsAt)}{" "}
          {formatTime(session.startsAt)}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Signups"
          value={`${activeBookings.length}/${session.capacity}${heldCount > 0 ? ` (+${heldCount} held)` : ""}`}
        />
        <StatCard label="Duration" value={`${durationMin} min`} />
        <StatCard label="Cancelled" value={cancelledBookings.length} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <h2 className="mb-4 font-600">General info</h2>
          <dl className="space-y-3 text-sm">
            <Row label="Class" value={session.classType.name} />
            <Row label="Date" value={formatDay(session.startsAt)} />
            <Row
              label="Time"
              value={`${formatTime(session.startsAt)} – ${formatTime(session.endsAt)}`}
            />
            <Row label="Location" value={session.location.name} />
            <Row
              label="Instructor"
              value={
                session.assignedInstructor?.name ?? session.instructor ?? "Unassigned"
              }
            />
            <Row label="Capacity" value={`${session.capacity} spots`} />
            {session.seriesId ? (
              <Row
                label="Series"
                value={`${seriesRemaining} class${
                  seriesRemaining === 1 ? "" : "es"
                } remaining, including this one`}
              />
            ) : null}
          </dl>
        </div>

        <div className="card p-6">
          <h2 className="mb-4 font-600">Add customer into this class</h2>
          <AddCustomerToClass
            sessionId={session.id}
            customers={customers.map((c) => {
              const info = creditInfoByUser.get(c.id);
              return {
                id: c.id,
                name: c.name,
                hasCredits: info?.hasCredits ?? false,
                hasRegularCredit: info?.hasRegularCredit ?? false,
                hasMakeupCredit: info?.hasMakeupCredit ?? false,
                makeupCredits: info?.makeupCredits ?? 0,
                partnerLabel: partnersOn.includes(c.partnerPlatform ?? "") ? partnerLabel(c.partnerPlatform) : null,
                alreadyBooked: alreadyBookedUserIds.has(c.id),
              };
            })}
            full={activeBookings.length + heldCount >= session.capacity}
          />
        </div>
      </div>

      <div className="card p-6">
        <SessionRosterTabs roster={roster} cancelledRoster={cancelledRoster} />
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card p-5 text-center">
      <p className="text-2xl font-600 text-magenta-deep">{value}</p>
      <p className="text-xs text-ink/40">{label}</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink/40">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}
