"use client";

import { useState } from "react";

/** Shows a newly made setup link (for about a minute after it's made). */
export default function SetupLink({ baseUrl, token }: { baseUrl: string; token: string | null }) {
  const [copied, setCopied] = useState(false);
  if (!token) return null;
  const link = `${baseUrl}/setup?token=${encodeURIComponent(token)}`;
  return (
    <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
      <p className="font-600 text-emerald-900">Setup link — send it privately to the school&apos;s owner</p>
      <p className="mt-1 text-xs text-emerald-800">
        It&apos;s shown only now. It works until they create their admin account; you can make a new one below if it&apos;s lost.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input readOnly value={link} className="input flex-1 text-xs" onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          className="btn-primary px-4 text-xs"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
          }}
        >
          {copied ? "Copied ✓" : "Copy"}
        </button>
      </div>
    </div>
  );
}
