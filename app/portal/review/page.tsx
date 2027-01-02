import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reviews, users } from "@/db/schema";
import { requireAccountHolder } from "@/lib/guards";
import { getSettings } from "@/lib/settings";
import { EXTRA_MAX, REVIEW_MAX, REVIEW_MIN, fullReviewText, shareTargets, shortName } from "@/lib/reviews";
import ReviewForm from "@/components/ReviewForm";
import ReviewPostFlow from "@/components/ReviewShare";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  rating: "Pick a star rating.",
  short: `Tell us a little more (at least ${REVIEW_MIN} characters).`,
  long: `That's a bit long. Please keep your answers a little shorter.`,
};

export default async function ReviewPage({ searchParams }: { searchParams: { saved?: string; error?: string; post?: string } }) {
  // Reviews are from the logged-in person, even while booking for a child.
  const session = await requireAccountHolder();
  const [me, mine, settings] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, session.userId) }),
    db.query.reviews.findFirst({ where: eq(reviews.userId, session.userId) }),
    getSettings(),
  ]);
  if (!me) return null;
  const targets = shareTargets(settings);
  const picked = (searchParams.post ?? "").split(",");
  const toPost = searchParams.saved ? targets.filter((t) => picked.includes(t.id)) : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-600">How was class? 💃</h1>
        <p className="text-sm text-ink/50">Write it once. We&apos;ll help you post it everywhere you pick.</p>
      </div>

      {searchParams.error && errors[searchParams.error] ? (
        <p className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{errors[searchParams.error]}</p>
      ) : null}

      <ReviewForm
        initial={mine ? { rating: mine.rating, body: mine.body, energy: mine.energy, instructor: mine.instructor, allowOnWebsite: mine.allowOnWebsite } : null}
        shortName={shortName(me.name)}
        targets={targets}
        minLength={REVIEW_MIN}
        maxLength={REVIEW_MAX}
        extraMax={EXTRA_MAX}
      />

      {mine && toPost.length > 0 ? (
        <section id="share" className="card space-y-4 p-6">
          <div>
            <h2 className="font-700">Thank you! 💛</h2>
          </div>
          <ReviewPostFlow text={fullReviewText(mine)} targets={toPost} />
        </section>
      ) : mine && searchParams.saved ? (
        <p className="rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep">Thank you for your review! 💛</p>
      ) : null}
    </div>
  );
}
