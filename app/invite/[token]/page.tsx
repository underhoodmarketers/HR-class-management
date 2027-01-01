import Link from "next/link";
import BrandMark from "@/components/BrandMark";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { dropInInvites, locations, waiverTemplate } from "@/db/schema";
import { AcceptInviteForm } from "@/components/AcceptInviteForm";
import { formatDay, formatTime } from "@/lib/utils";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: { token: string } }) {
  const [invite, waiver, studios] = await Promise.all([
    db.query.dropInInvites.findFirst({
      where: eq(dropInInvites.token, params.token),
      with: { inviter: true, session: { with: { location: true, classType: true } } },
    }),
    db.query.waiverTemplate.findFirst({ where: eq(waiverTemplate.kind, "adult"), orderBy: [desc(waiverTemplate.version)] }),
    db
      .select()
      .from(locations)
      .where(and(eq(locations.active, true), isNull(locations.archivedAt))),
  ]);

  const invalid = !invite || invite.status !== "pending";

  return (
    <main className="grid min-h-screen place-items-center bg-cream px-6 py-12">
      <div className="w-full max-w-lg">
        <Link href="/" className="mb-8 block text-center font-display text-2xl font-600">
          <BrandMark size="lg" />
        </Link>
        <div className="card p-7">
          {invalid ? (
            <>
              <h1 className="mb-1 text-lg font-700">This invite isn&apos;t available</h1>
              <p className="text-sm text-ink/50">
                It&apos;s either already been used or the link isn&apos;t valid. If you think that&apos;s
                wrong, ask whoever sent it to check with the studio.
              </p>
            </>
          ) : (
            <>
              <h1 className="mb-1 text-lg font-700">
                {invite.inviter.name} got you a Drop-In class!
              </h1>
              <p className="mb-6 text-sm text-ink/50">
                {invite.session && !invite.session.canceled && invite.session.startsAt > new Date() ? (
                  <>
                    You&apos;re going to{" "}
                    <span className="font-600 text-ink/70">
                      {invite.session.classType.name} at {invite.session.location.name},{" "}
                      {formatDay(invite.session.startsAt)} {formatTime(invite.session.startsAt)}
                    </span>{" "}
                    — your spot is saved. Set up your own profile and sign our liability waiver to be
                    booked in. This is separate from {invite.inviter.name}&apos;s account.
                  </>
                ) : (
                  <>
                    Set up your own profile to sign our liability waiver and book your class — this is
                    separate from {invite.inviter.name}&apos;s account.
                  </>
                )}
              </p>
              <AcceptInviteForm
                token={invite.token}
                friendName={invite.friendName}
                friendPhone={invite.friendPhone}
                friendEmail={invite.friendEmail}
                waiverTitle={waiver?.title ?? "Liability Waiver"}
                waiverBody={
                  waiver?.body ??
                  `By joining ${(await getSettings()).name} you acknowledge the physical nature of dance fitness and participate at your own risk.`
                }
                studios={studios}
              />
            </>
          )}
        </div>
        {!invalid ? (
          <p className="mt-6 text-center text-sm text-ink/60">
            Already have an account?{" "}
            <Link href="/login" className="font-semibold text-magenta">
              Sign in
            </Link>
          </p>
        ) : null}
      </div>
    </main>
  );
}
