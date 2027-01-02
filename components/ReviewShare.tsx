"use client";

import { useState } from "react";
import { markReviewShared } from "@/app/actions/reviews";

type Target = { id: "google" | "facebook" | "yelp" | "instagram"; label: string; url: string | null; handle?: string | null };

const blurb: Record<Target["id"], string> = {
  google: "Paste your review and pick your stars on Google.",
  facebook: "Paste it as a recommendation on our Facebook page.",
  yelp: "Paste it on our Yelp page.",
  instagram: "Share it on your story or feed. The caption is copied for you, tag included.",
};

/**
 * "Post it there too": each button copies the review (with a tag for
 * Instagram) and opens that site, where the customer posts it themselves,
 * from their own account. Nothing is ever posted for them.
 */
export default function ReviewShare({ text, targets, shared }: { text: string; targets: Target[]; shared: string[] }) {
  const [done, setDone] = useState<string[]>(shared);
  const [copied, setCopied] = useState<string | null>(null);

  async function go(t: Target) {
    const copy = t.id === "instagram" && t.handle ? `${text}\n\n@${t.handle} 💃` : text;
    // Open first (in the tap itself), so phones don't block the new tab.
    window.open(t.url!, "_blank", "noopener");
    try {
      await navigator.clipboard.writeText(copy);
      setCopied(t.id);
    } catch {
      setCopied(null);
    }
    setDone((d) => (d.includes(t.id) ? d : [...d, t.id]));
    markReviewShared(t.id).catch(() => {});
  }

  if (targets.length === 0) return null;
  return (
    <div className="space-y-3">
      {targets.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white p-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {t.label} {done.includes(t.id) ? <span className="text-xs font-400 text-emerald-700">✓ opened</span> : null}
            </p>
            <p className="text-xs text-ink/50">
              {copied === t.id ? "Copied! Paste it there, then post." : blurb[t.id]}
            </p>
          </div>
          <button type="button" onClick={() => go(t)} className="btn-primary px-4 text-sm">
            Copy &amp; open {t.label}
          </button>
        </div>
      ))}
      <p className="text-xs text-ink/40">
        You post it yourself, from your own account. We never post anything for you. Skip any you&apos;d rather not.
      </p>
    </div>
  );
}
