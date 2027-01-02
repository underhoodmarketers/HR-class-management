"use client";

import { useEffect, useRef, useState } from "react";
import { markReviewShared } from "@/app/actions/reviews";

type Target = { id: "google" | "facebook" | "yelp" | "instagram"; label: string; url: string | null; handle?: string | null };

const how: Record<Target["id"], string[]> = {
  google: ["Sign in to your Google account if asked.", "Pick your stars, paste your review and tap Post."],
  facebook: ["Log in to Facebook if asked.", "Choose “Yes” to recommend us, paste your review and post."],
  yelp: ["Log in to Yelp if asked.", "Tap “Write a review”, pick your stars, paste it and post."],
  instagram: ["Log in to Instagram if asked.", "Share a story or post, paste the caption (it tags us) and share."],
};

/**
 * After saving, walks the customer through each site they ticked, one at a
 * time: we copy their review, they open the site, sign in to their own
 * account there and post it themselves. Nothing is posted for them.
 */
export default function ReviewPostFlow({ text, targets }: { text: string; targets: Target[] }) {
  const [step, setStep] = useState(0);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Bring the steps into view right after saving (they sit below the form).
  useEffect(() => {
    box.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);
  if (targets.length === 0) return null;

  if (step >= targets.length) {
    return (
      <p ref={box as never} className="rounded-xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep">
        All done. Thank you for spreading the word! 💛
      </p>
    );
  }

  const t = targets[step];
  const copyText = t.id === "instagram" && t.handle ? `${text}\n\n@${t.handle} 💃` : text;

  async function open() {
    // Open in the tap itself, so phones don't block the new tab.
    window.open(t.url!, "_blank", "noopener");
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
    } catch {
      setCopied(false);
    }
    setOpened(true);
    markReviewShared(t.id).catch(() => {});
  }
  function next() {
    setStep((s) => s + 1);
    setOpened(false);
    setCopied(false);
  }

  return (
    <div ref={box} className="space-y-4 rounded-xl border border-ink/10 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/40">
        Posting your review · {step + 1} of {targets.length}
      </p>
      <h3 className="text-lg font-700">{t.label}</h3>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink/70">
        <li>Tap <strong>Open {t.label}</strong>. We copy your review for you.</li>
        {how[t.id].map((line) => (
          <li key={line}>{line}</li>
        ))}
        <li>Come back here and tap <strong>{step + 1 < targets.length ? "Next" : "Finish"}</strong>.</li>
      </ol>
      {opened ? (
        <p className="text-xs text-emerald-700">
          {copied ? "Your review is copied. Paste it there." : "Couldn't copy automatically. Select your review below and copy it."}
        </p>
      ) : null}
      {opened && !copied ? (
        <textarea readOnly value={copyText} rows={4} className="input text-xs" onFocus={(e) => e.currentTarget.select()} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={open} className="btn-primary px-4 text-sm">
          Open {t.label}
        </button>
        <button type="button" onClick={next} className="rounded-full px-4 py-2 text-sm font-600 text-magenta hover:bg-blush">
          {opened ? (step + 1 < targets.length ? "Next" : "Finish") : "Skip"}
        </button>
      </div>
      <p className="text-xs text-ink/40">You sign in and post from your own account. We never post anything for you.</p>
    </div>
  );
}
