import { getSettings } from "@/lib/settings";
import SettingsForm from "@/components/SettingsForm";
import { STUDIO_TZ, CURRENCY } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { logoDataUrl, updatedAt, ...settings } = await getSettings();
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
        timeZone={STUDIO_TZ}
        currency={CURRENCY}
      />
    </div>
  );
}
