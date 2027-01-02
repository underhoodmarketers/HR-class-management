"use client";

import { Fragment, useRef, useState } from "react";
import { saveReview } from "@/app/actions/reviews";

export type PostTarget = { id: "google" | "facebook" | "yelp" | "instagram"; label: string; url: string | null; handle?: string | null };

export const OPENED_KEY = "review_opened_site";

/** What gets copied for a site: the review, plus the studio's tag on Instagram. */
export function copyTextFor(t: PostTarget, text: string) {
  return t.id === "instagram" && t.handle ? `${text}\n\n@${t.handle} 💃` : text;
}

const ratingWords = ["", "Not for me", "Okay", "Good", "Great", "Loved it!"];

/**
 * One tap: stars, a few words, tick where else to post, then "Post my
 * review". That tap saves it for the website and (being a real tap, so
 * phones allow it) opens the first ticked site with the review copied.
 * The customer posts it there from their own account.
 */
export default function ReviewForm({
  initial,
  shortName,
  targets,
  minLength,
  maxLength,
}: {
  initial: { rating: number; body: string; allowOnWebsite: boolean } | null;
  shortName: string;
  targets: PostTarget[];
  minLength: number;
  maxLength: number;
}) {
  const [rating, setRating] = useState(initial?.rating ?? 0);
  const [hover, setHover] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const body = useRef<HTMLTextAreaElement>(null);
  const shown = hover || rating;

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (!e.currentTarget.checkValidity() || !rating) return;
    const first = targets.find((t) => picked.includes(t.id));
    sessionStorage.removeItem(OPENED_KEY);
    if (first?.url) {
      window.open(first.url, "_blank", "noopener");
      navigator.clipboard.writeText(copyTextFor(first, body.current?.value.trim() ?? "")).catch(() => {});
      sessionStorage.setItem(OPENED_KEY, first.id);
    }
  }

  return (
    <form action={saveReview} onSubmit={onSubmit} className="card space-y-5 p-6">
      <div>
        <div className="flex items-center gap-3" onMouseLeave={() => setHover(0)}>
          <div className="flex gap-1 text-4xl" role="radiogroup" aria-label="Your rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <Fragment key={n}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} star${n > 1 ? "s" : ""}`}
                  onClick={() => setRating(n)}
                  onMouseEnter={() => setHover(n)}
                  className={n <= shown ? "text-amber-400" : "text-ink/15"}
                >
                  ★
                </button>
              </Fragment>
            ))}
          </div>
          <span className="text-sm font-semibold text-ink/60">{shown ? ratingWords[shown] : "Tap to rate"}</span>
        </div>
        <input type="hidden" name="rating" value={rating || ""} />
      </div>

      <textarea
        ref={body}
        name="body"
        rows={4}
        required
        minLength={minLength}
        maxLength={maxLength}
        defaultValue={initial?.body ?? ""}
        placeholder="What do you love about class?"
        className="input text-base"
        aria-label="Your review"
      />

      {targets.length > 0 ? (
        <div>
          <p className="mb-2 text-sm font-semibold text-ink/70">Also post it on</p>
          <div className="flex flex-wrap gap-2">
            {targets.map((t) => {
              const on = picked.includes(t.id);
              return (
                <label
                  key={t.id}
                  className={`cursor-pointer select-none rounded-full border px-4 py-2 text-sm font-semibold transition ${
                    on ? "border-magenta bg-magenta text-white" : "border-ink/15 text-ink/70 hover:border-magenta/40"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="postTo"
                    value={t.id}
                    checked={on}
                    onChange={() => setPicked((p) => (on ? p.filter((x) => x !== t.id) : [...p, t.id]))}
                    className="sr-only"
                  />
                  {on ? "✓ " : ""}
                  {t.label}
                </label>
              );
            })}
          </div>
        </div>
      ) : null}

      <label className="flex items-center gap-2 text-sm text-ink/60">
        <input type="checkbox" name="allowOnWebsite" defaultChecked={initial ? initial.allowOnWebsite : true} className="h-4 w-4 accent-magenta" />
        Show on our website as &ldquo;{shortName}&rdquo;
      </label>

      <button className="btn-primary w-full py-3 text-base" disabled={!rating}>
        {initial ? "Update my review" : "Post my review"}
      </button>
      {picked.length > 0 ? (
        <p className="-mt-2 text-center text-xs text-ink/40">
          We&apos;ll copy your review and open {targets.find((t) => picked.includes(t.id))?.label}. Just paste and post from your own account.
        </p>
      ) : null}
    </form>
  );
}
