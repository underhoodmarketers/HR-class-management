import { Fragment } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reviews, users } from "@/db/schema";
import { requireAccountHolder } from "@/lib/guards";
import { getSettings } from "@/lib/settings";
import { REVIEW_MAX, REVIEW_MIN, shareTargets, shortName } from "@/lib/reviews";
import { saveReview } from "@/app/actions/reviews";
import ReviewShare from "@/components/ReviewShare";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  rating: "Pick a star rating.",
  short: `Tell us a little more (at least ${REVIEW_MIN} characters).`,
  long: `That's a bit long. Please keep it under ${REVIEW_MAX} characters.`,
};

export default async function ReviewPage({ searchParams }: { searchParams: { saved?: string; error?: string } }) {
  // Reviews are from the logged-in person, even while booking for a child.
  const session = await requireAccountHolder();
  const [me, mine, settings] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, session.userId) }),
    db.query.reviews.findFirst({ where: eq(reviews.userId, session.userId) }),
    getSettings(),
  ]);
  if (!me) return null;
  const targets = shareTargets(settings);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-600">Share your experience</h1>
        <p className="text-sm text-ink/50">
          Write one honest review. It can go on our website, and you can post the same words on Google, Facebook and more.
        </p>
      </div>

      {searchParams.error && errors[searchParams.error] ? (
        <p className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{errors[searchParams.error]}</p>
      ) : null}

      <form action={saveReview} className="card space-y-4 p-6">
        <h2 className="font-700">{mine ? "Your review" : "1. Write your review"}</h2>
        <fieldset>
          <legend className="label">Your rating</legend>
          {/* Reversed so later siblings are the lower stars: checking or hovering one lights it and those below. */}
          <div className="flex flex-row-reverse justify-end gap-1 text-3xl">
            {[5, 4, 3, 2, 1].map((n) => (
              <Fragment key={n}>
                <input type="radio" id={`star-${n}`} name="rating" value={n} defaultChecked={mine?.rating === n} required className="peer sr-only" />
                <label
                  htmlFor={`star-${n}`}
                  title={`${n} star${n > 1 ? "s" : ""}`}
                  className="cursor-pointer text-ink/20 hover:text-amber-400 peer-checked:text-amber-400 [&:hover~label]:text-amber-400"
                >
                  ★
                </label>
              </Fragment>
            ))}
          </div>
        </fieldset>
        <div>
          <label className="label" htmlFor="body">Your review</label>
          <textarea
            id="body"
            name="body"
            rows={6}
            required
            minLength={REVIEW_MIN}
            maxLength={REVIEW_MAX}
            defaultValue={mine?.body ?? ""}
            placeholder="What's a class like? What do you enjoy? How has it helped you?"
            className="input"
          />
        </div>
        <label className="flex items-start gap-2 text-sm text-ink/70">
          <input type="checkbox" name="allowOnWebsite" defaultChecked={mine ? mine.allowOnWebsite : true} className="mt-0.5 h-4 w-4 accent-magenta" />
          <span>
            Show my review on the {settings.name} website as &ldquo;{shortName(me.name)}&rdquo;.
          </span>
        </label>
        <button className="btn-primary w-full">{mine ? "Update my review" : "Save my review"}</button>
      </form>

      {mine && targets.length > 0 ? (
        <section id="share" className="card space-y-4 p-6">
          <div>
            <h2 className="font-700">2. Post it there too (optional)</h2>
            <p className="text-sm text-ink/50">
              {searchParams.saved ? "Thank you! 💛 " : ""}
              Reviews help new dancers find us. Tap a button: we copy your review, open that site, and you paste and post it.
            </p>
          </div>
          <ReviewShare text={mine.body} targets={targets} shared={mine.sharedTo} />
        </section>
      ) : mine && searchParams.saved ? (
        <p className="rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep">Thank you for your review! 💛</p>
      ) : null}
    </div>
  );
}
