"use client";

import { useState } from "react";

export type FinderSchool = { slug: string; name: string; url: string };

/** The platform's front door (what the phone app opens): find your school. */
export default function SchoolFinder({ schools, appName }: { schools: FinderSchool[]; appName: string }) {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const shown = query ? schools.filter((s) => s.name.toLowerCase().includes(query)) : schools;
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-12">
      <h1 className="font-display text-3xl font-600">{appName}</h1>
      <p className="mt-1 text-sm text-ink/60">Find your dance school to sign in or book a class.</p>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search for your school"
        autoFocus
        className="input mt-6"
        aria-label="Search for your school"
      />
      <ul className="mt-4 divide-y divide-ink/5 rounded-2xl bg-white shadow-card">
        {shown.map((s) => (
          <li key={s.slug}>
            <a href={`${s.url}/login`} className="flex items-center justify-between px-4 py-3 hover:bg-ink/[0.03]">
              <span className="font-600">{s.name}</span>
              <span className="text-ink/30">→</span>
            </a>
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="px-4 py-6 text-center text-sm text-ink/50">
            No school matches &ldquo;{q}&rdquo;. Ask your school for their app link.
          </li>
        ) : null}
      </ul>
    </main>
  );
}
