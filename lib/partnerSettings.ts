import "server-only";
import { getSettings } from "./settings";
import { PARTNER_PLATFORMS, isPartnerPlatform, type PartnerPlatform } from "./partners";

/** The partner platforms this school has switched on in Settings. */
export async function enabledPartners(): Promise<PartnerPlatform[]> {
  const s = await getSettings();
  return (Object.keys(PARTNER_PLATFORMS) as PartnerPlatform[]).filter((p) =>
    p === "classpass" ? s.classpassEnabled : s.gympassEnabled
  );
}

/** True when value is a partner platform that is switched on. */
export async function isEnabledPartner(value: unknown): Promise<boolean> {
  return isPartnerPlatform(value) && (await enabledPartners()).includes(value);
}
