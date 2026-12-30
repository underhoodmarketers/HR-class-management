import Link from "next/link";
import { eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { locations, users } from "@/db/schema";
import { createInstructor, deleteInstructor, setInstructorPayRate } from "@/app/actions/admin";
import { getSettings } from "@/lib/settings";
import { formatMoney, currencyCode } from "@/lib/utils";
import ConfirmDeleteButton from "@/components/ConfirmDeleteButton";
import { CONTACT_ERROR_MESSAGES, PHONE_INPUT_PATTERN, PHONE_INPUT_TITLE } from "@/lib/contact";

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  pay_rate: "Pay per class must be an amount between 0 and 10,000, or blank for the school default.",
  ...CONTACT_ERROR_MESSAGES,
  invalid: "Fill in name, email, an 8+ character password, and at least one studio.",
  exists: "An account with that email already exists.",
};

export default async function InstructorsPage({
  searchParams,
}: {
  searchParams: { created?: string; deleted?: string; error?: string; rateSaved?: string };
}) {
  const defaultRateCents = (await getSettings()).instructorRateCents;
  const [studios, instructors] = await Promise.all([
    db.select().from(locations).where(isNull(locations.archivedAt)),
    db.query.users.findMany({
      where: eq(users.role, "instructor"),
      orderBy: (u, { desc }) => [desc(u.createdAt)],
      with: { instructorLocations: { with: { location: true } } },
    }),
  ]);

  const banner =
    searchParams.error && errorMessages[searchParams.error]
      ? { tone: "error" as const, text: errorMessages[searchParams.error] }
      : searchParams.created
      ? { tone: "ok" as const, text: "Instructor created." }
      : searchParams.deleted
      ? { tone: "ok" as const, text: "Instructor deleted." }
      : searchParams.rateSaved
      ? { tone: "ok" as const, text: "Pay rate saved." }
      : null;

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-600">Instructors</h1>
          <p className="text-sm text-ink/50">
            Staff accounts that can see customers and class rosters for their assigned studio(s).
          </p>
        </div>
        <Link href="/admin/instructor-pay" className="btn-subtle whitespace-nowrap px-4 py-2 text-sm">
          Instructor pay →
        </Link>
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

      <div className="grid gap-8 lg:grid-cols-[380px_1fr]">
        <div className="card h-fit p-6">
          <h2 className="mb-4 font-600">New instructor</h2>
          {studios.length === 0 ? (
            <p className="text-sm text-ink/50">
              Add a studio first on the Studios &amp; classes page.
            </p>
          ) : (
            <form action={createInstructor} className="space-y-4">
              <div>
                <label className="label">Full name</label>
                <input name="name" required className="input" />
              </div>
              <div>
                <label className="label">Email</label>
                <input name="email" type="email" required className="input" />
              </div>
              <div>
                <label className="label">
                  Phone <span className="font-400 text-ink/40">(optional)</span>
                </label>
                <input name="phone" type="tel"
                inputMode="tel"
                pattern={PHONE_INPUT_PATTERN}
                title={PHONE_INPUT_TITLE}
                placeholder="(469) 555-0123" className="input" />
              </div>
              <div>
                <label className="label">Temporary password</label>
                <input name="password" type="text" required minLength={8} className="input" />
                <p className="mt-1 text-xs text-ink/40">
                  Share this with the instructor — they can change it later.
                </p>
              </div>
              <div>
                <label className="label">Studios</label>
                <div className="space-y-1.5 rounded-xl border border-ink/10 p-3">
                  {studios.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="locationIds" value={s.id} className="h-4 w-4 accent-magenta" />
                      {s.name}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-ink/40">
                  They&apos;ll only see customers and classes at the studios checked here.
                </p>
              </div>
              <div>
                <label className="label">
                  Pay per class ({currencyCode()}) <span className="font-400 normal-case text-ink/40">(optional)</span>
                </label>
                <input name="payRate" type="number" min={0} step="0.01" placeholder={(defaultRateCents / 100).toFixed(2)} className="input" />
                <p className="mt-1 text-xs text-ink/40">
                  Leave blank to use the school default ({formatMoney(defaultRateCents)}, set in Settings).
                </p>
              </div>
              <button className="btn-primary w-full">Create instructor</button>
            </form>
          )}
        </div>

        <div className="space-y-3">
          {instructors.length === 0 ? (
            <div className="card p-6 text-sm text-ink/40">No instructors yet.</div>
          ) : (
            instructors.map((i) => (
              <div key={i.id} className="card flex items-center justify-between p-5">
                <div>
                  <p className="font-600">{i.name}</p>
                  <p className="text-sm text-ink/50">
                    {i.email}
                    {i.phone ? ` · ${i.phone}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-ink/40">
                    {i.instructorLocations.length
                      ? i.instructorLocations.map((il) => il.location.name).join(", ")
                      : "No studios assigned"}
                  </p>
                  <form action={setInstructorPayRate} className="mt-2 flex flex-wrap items-center gap-2">
                    <input type="hidden" name="id" value={i.id} />
                    <label className="text-xs text-ink/50" htmlFor={`rate-${i.id}`}>
                      Pay per class
                    </label>
                    <input
                      id={`rate-${i.id}`}
                      name="payRate"
                      type="number"
                      min={0}
                      step="0.01"
                      defaultValue={i.payRateCents != null ? (i.payRateCents / 100).toFixed(2) : ""}
                      placeholder={(defaultRateCents / 100).toFixed(2)}
                      className="input w-24 px-2.5 py-1.5 text-xs"
                    />
                    <button className="rounded-full px-3 py-1 text-xs font-semibold text-magenta hover:bg-blush">Save</button>
                    <span className="text-xs text-ink/40">
                      {i.payRateCents != null ? "own rate" : `school default (${formatMoney(defaultRateCents)})`}
                    </span>
                  </form>
                </div>
                <ConfirmDeleteButton
                  id={i.id}
                  action={deleteInstructor}
                  confirmText={`Delete ${i.name}?\n\nThis removes their instructor account. This can't be undone.`}
                  className="rounded-full px-3 py-1.5 text-xs text-red-600 hover:bg-red-50"
                />
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
