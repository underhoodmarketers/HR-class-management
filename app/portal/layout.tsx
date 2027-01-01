import Link from "next/link";
import BrandMark from "@/components/BrandMark";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { waiverStatus } from "@/lib/waiver";
import { requireUser } from "@/lib/guards";
import { logoutAction } from "@/app/actions/auth";
import MobileNav from "@/components/MobileNav";
import WaiverGateModal from "@/components/WaiverGateModal";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const nav = [
  { href: "/portal", label: "Home" },
  { href: "/portal/schedule", label: "Schedule" },
  { href: "/portal/packages", label: "Packages" },
  { href: "/portal/bookings", label: "My classes" },
  { href: "/portal/leaderboard", label: "Leaderboard" },
  { href: "/portal/profile", label: "Profile" },
];

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireUser();

  // Waiver is a customer-only requirement (not applicable to staff who
  // happen to browse into /portal). Missing entirely, or signed against an
  // older template version than what's current, both count as "not signed."
  // Under-18s sign the minor waiver (by a parent/guardian) once the studio has one.
  let waiverGate: { title: string; body: string; minor: boolean } | null = null;
  if (session.role === "customer") {
    const me = await db.query.users.findFirst({ where: eq(users.id, session.userId), columns: { dob: true } });
    const { kind, template, needed } = await waiverStatus(session.userId, me?.dob);
    if (needed) {
      waiverGate = {
        minor: kind === "minor",
        title: template?.title ?? "Liability Waiver",
        body:
          template?.body ??
          `By joining ${(await getSettings()).name} you acknowledge the physical nature of dance fitness and participate at your own risk.`,
      };
    }
  }

  return (
    <div className="min-h-screen bg-cream">
      <header className="sticky top-0 z-20 border-b border-ink/5 bg-white/90 backdrop-blur">
        <div className="relative mx-auto flex max-w-4xl items-center justify-between px-5 py-3">
          <div className="flex items-center gap-2">
            <MobileNav items={nav}>
              <form action={logoutAction}>
                <button className="block w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-magenta hover:bg-blush">
                  Sign out
                </button>
              </form>
            </MobileNav>
            <Link href="/portal" className="font-display text-lg font-600">
              <BrandMark size="sm" />
            </Link>
          </div>
          <nav className="hidden items-center gap-1 lg:flex">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-full px-3 py-1.5 text-sm font-medium text-ink/60 hover:bg-blush hover:text-magenta-deep"
              >
                {item.label}
              </Link>
            ))}
            <form action={logoutAction} className="ml-1">
              <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-magenta">
                Sign out
              </button>
            </form>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-8">
        <p className="mb-6 text-sm text-ink/40">Hi, {session.name.split(" ")[0]} 👋</p>
        {children}
      </main>
      {waiverGate ? <WaiverGateModal waiverTitle={waiverGate.title} waiverBody={waiverGate.body} minor={waiverGate.minor} /> : null}
    </div>
  );
}
