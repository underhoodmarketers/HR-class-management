import type { Metadata } from "next";
import { Poppins, Fraunces } from "next/font/google";
import "./globals.css";
import { getSettings, localeOf } from "@/lib/settings";
import { paletteVars } from "@/lib/theme";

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
  const s = await getSettings();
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
            __html: `window.__STUDIO_LOCALE__=${JSON.stringify(localeOf(s)).replace(/</g, "\\u003c")};`,
          }}
        />
      </head>
      <body className="font-sans">{children}</body>
    </html>
  );
}
