import { getSettings } from "@/lib/settings";
import SettingsForm from "@/components/SettingsForm";
import { gte, count } from "drizzle-orm";
import { db } from "@/db";
import { classSessions } from "@/db/schema";
import { studioLocale } from "@/lib/utils";
import { localeOptions } from "@/lib/localeOptions";


export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { logoDataUrl, updatedAt, ...settings } = await getSettings();
  const loc = studioLocale();
  const [{ upcoming }] = await db
    .select({ upcoming: count() })
    .from(classSessions)
    .where(gte(classSessions.startsAt, new Date()));
  const { timeZones, currencies, locales } = localeOptions(loc);
  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="font-display text-3xl font-600">Settings</h1>
        <p className="text-sm text-ink/50">Your school’s name, logo, colours and contact details, shown across the whole app.</p>
      </div>
      <SettingsForm
        settings={settings}
        hasLogo={Boolean(logoDataUrl)}
        logoVersion={updatedAt.getTime()}
        timeZone={loc.timeZone}
        currency={loc.currency}
        locale={loc.locale}
        timeZones={timeZones}
        currencies={currencies}
        locales={locales}
        upcomingClasses={upcoming}
      />
    </div>
  );
}
