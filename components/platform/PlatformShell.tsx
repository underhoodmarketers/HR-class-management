import Link from "next/link";
import { platformLogout } from "@/app/actions/platform";

/** The frame around every signed-in Platform page. */
export default function PlatformShell({ email, children }: { email: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-ink/10 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-5">
            <Link href="/platform" className="font-display text-lg font-600">
              Platform
            </Link>
            <nav className="flex gap-4 text-sm text-ink/60">
              <Link href="/platform" className="hover:text-ink">Schools</Link>
              <Link href="/platform/schools/new" className="hover:text-ink">Add a school</Link>
              <Link href="/platform/activity" className="hover:text-ink">Activity</Link>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-xs text-ink/50">
            <span>{email}</span>
            <form action={platformLogout}>
              <button className="rounded-full px-3 py-1 font-600 text-ink/70 hover:bg-ink/5">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>
    </div>
  );
}

export function Banner({ tone, text }: { tone: "ok" | "error"; text: string }) {
  return (
    <p
      className={`mb-5 rounded-xl px-4 py-2.5 text-sm ${
        tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"
      }`}
    >
      {text}
    </p>
  );
}

export function money(cents: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(cents / 100);
  } catch {
    return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
  }
}

export function ago(d: Date | null) {
  if (!d) return "never";
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
