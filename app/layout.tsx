import { headers } from "next/headers";
import type { Metadata } from "next";
import { Poppins, Fraunces } from "next/font/google";
import "./globals.css";
import { getSettings, localeOf } from "@/lib/settings";
import { paletteVars } from "@/lib/theme";
import { stripePublishableKey } from "@/lib/stripe";
import { allSchools, currentSchoolOrNull, isPlatformHost, requestHost, schoolBaseUrl } from "@/lib/tenant";
import SchoolFinder from "@/components/SchoolFinder";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-poppins",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-fraunces",
});

export async function generateMetadata(): Promise<Metadata> {
  if (headers().get("x-platform-area") === "1") return { title: "Platform — all schools", robots: { index: false } };
  if (!(await currentSchoolOrNull())) return { title: process.env.PLATFORM_NAME || "Find your school" };
  const s = await getSettings();
  return {
    title: `${s.name} — Studio`,
    description: `Class scheduling, memberships, and member portal for ${s.name}.`,
    icons: s.logoDataUrl ? { icon: "/brand/logo" } : undefined,
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The Platform dashboard (all schools) isn't inside any one school.
  if (headers().get("x-platform-area") === "1") {
    return (
      <html lang="en" className={`${poppins.variable} ${fraunces.variable}`}>
        <body className="bg-[#f7f6f3] font-sans">{children}</body>
      </html>
    );
  }
  const school = await currentSchoolOrNull();
  if (!school) return <NoSchool />;
  const s = await getSettings();
  const stripePk = await stripePublishableKey();
  return (
    <html
      lang="en"
      className={`${poppins.variable} ${fraunces.variable}`}
      style={paletteVars(s.brandColor, s.accentColor) as React.CSSProperties}
    >
      <head>
        {/* The school's time zone / currency / format for browser-side dates and prices (lib/utils.ts). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__STUDIO_LOCALE__=${JSON.stringify(localeOf(s)).replace(/</g, "\\u003c")};window.__STRIPE_PK__=${JSON.stringify(stripePk).replace(/</g, "\\u003c")};`,
          }}
        />
      </head>
      <body className="font-sans">{children}</body>
    </html>
  );
}

/**
 * An address that isn't one school: the platform's own address (what the
 * phone app opens) shows the school finder; anything else says so plainly.
 */
async function NoSchool() {
  const host = requestHost();
  const finder = isPlatformHost(host);
  const schools = finder
    ? (await allSchools())
        .filter((x) => x.active && x.listed)
        .map((x) => ({ slug: x.slug, name: x.name, url: schoolBaseUrl(x) }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  return (
    <html lang="en" className={`${poppins.variable} ${fraunces.variable}`}>
      <body className="bg-blush/20 font-sans">
        {finder ? (
          <SchoolFinder schools={schools} appName={process.env.PLATFORM_NAME || "Find your school"} />
        ) : (
          <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 text-center">
            <h1 className="font-display text-2xl font-600">School not available</h1>
            <p className="mt-2 text-sm text-ink/60">
              There&apos;s no active school at this address. Check the link your school sent you, or contact them.
            </p>
          </main>
        )}
      </body>
    </html>
  );
}
