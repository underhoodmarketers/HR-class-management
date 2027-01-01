import Link from "next/link";
import { notFound } from "next/navigation";
import { enabledPartners } from "@/lib/partnerSettings";
import { PARTNER_PLATFORMS } from "@/lib/partners";
import BrandMark from "@/components/BrandMark";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { locations, waiverTemplate } from "@/db/schema";
import { PartnerSignupForm } from "@/components/PartnerSignupForm";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

async function partnerNames() {
  return (await enabledPartners()).map((p) => PARTNER_PLATFORMS[p].replace(" (Wellhub)", ""));
}

export async function generateMetadata() {
  return { title: `${(await partnerNames()).join(" & ") || "Partner"} registration — ${(await getSettings()).name}` };
}

/**
 * Public, one-time registration link for ClassPass / Gympass customers:
 * profile + platform + liability waiver, no password or package.
 */
export default async function PartnerRegistrationPage() {
  const platforms = await enabledPartners();
  // The school doesn't take ClassPass or Gympass members.
  if (platforms.length === 0) notFound();
  const names = (await partnerNames()).join(" or ");
  const [waiver, studios] = await Promise.all([
    db.query.waiverTemplate.findFirst({ where: eq(waiverTemplate.kind, "adult"), orderBy: [desc(waiverTemplate.version)] }),
    db
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(and(eq(locations.active, true), isNull(locations.archivedAt))),
  ]);

  return (
    <main className="grid min-h-screen place-items-center bg-cream px-6 py-12">
      <div className="w-full max-w-lg">
        <Link href="/" className="mb-8 block text-center font-display text-2xl font-600">
          <BrandMark size="lg" />
        </Link>
        <div className="card p-7">
          <h1 className="mb-1 text-lg font-700">Coming from {names}?</h1>
          <p className="mb-6 text-sm text-ink/50">
            Welcome! Register once before your first class: tell us a little about yourself and sign our
            liability waiver. You&apos;ll keep booking through your {names} app — no password
            or package needed here.
          </p>
          <PartnerSignupForm
            platforms={platforms}
            waiverTitle={waiver?.title ?? "Liability Waiver"}
            waiverBody={
              waiver?.body ??
              `By joining ${(await getSettings()).name} you acknowledge the physical nature of dance fitness and participate at your own risk.`
            }
            studios={studios}
          />
        </div>
        <p className="mt-6 text-center text-sm text-ink/60">
          Want to buy a class package directly instead?{" "}
          <Link href="/signup" className="font-semibold text-magenta">
            Create a member profile
          </Link>
        </p>
      </div>
    </main>
  );
}
