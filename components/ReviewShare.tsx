"use client";

import { useEffect, useRef, useState } from "react";
import { markReviewShared } from "@/app/actions/reviews";
import { OPENED_KEY, copyTextFor, type PostTarget } from "./ReviewForm";

/**
 * After posting: the sites they ticked. The first one was opened by the
 * Post tap itself; each other one is a single big button (copy + open).
 * The customer posts there from their own account; nothing is posted for them.
 */
export default function ReviewPostFlow({ text, targets }: { text: string; targets: PostTarget[] }) {
  const [done, setDone] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opened = sessionStorage.getItem(OPENED_KEY);
    sessionStorage.removeItem(OPENED_KEY);
    if (opened && targets.some((t) => t.id === opened)) {
      setDone([opened]);
      markReviewShared(opened).catch(() => {});
    }
    box.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [targets]);

  function open(t: PostTarget) {
    window.open(t.url!, "_blank", "noopener");
    navigator.clipboard.writeText(copyTextFor(t, text)).catch(() => {});
    setDone((d) => (d.includes(t.id) ? d : [...d, t.id]));
    markReviewShared(t.id).catch(() => {});
  }

  const left = targets.filter((t) => !done.includes(t.id));
  return (
    <div ref={box} className="space-y-3">
      <p className="text-sm text-ink/60">
        {left.length === 0 ? "All done. Thank you for spreading the word!" : "Your review is copied. Paste it and post."}
      </p>
      {targets.map((t) =>
        done.includes(t.id) ? (
          <p key={t.id} className="flex items-center justify-between rounded-full bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
            {t.label} <span>✓ opened</span>
          </p>
        ) : (
          <button key={t.id} type="button" onClick={() => open(t)} className="btn-primary w-full py-3 text-base">
            Post on {t.label} →
          </button>
        )
      )}
      <p className="text-center text-xs text-ink/40">Sign in there if asked. You post it yourself; we never post for you.</p>
    </div>
  );
}
