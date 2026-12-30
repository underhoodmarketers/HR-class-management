import "server-only";

/** Common date/number formats offered in Settings and setup. */
const LOCALES = ["en-US", "en-GB", "en-CA", "en-AU", "en-IN", "en-NZ", "en-IE", "en-SG", "en-ZA", "fr-FR", "fr-CA", "de-DE", "es-ES", "es-MX", "it-IT", "nl-NL", "pt-BR", "pt-PT", "ja-JP", "zh-CN", "ar-AE", "hi-IN"];

function localeExample(tag: string): string {
  const d = new Date(Date.UTC(2026, 11, 31, 18, 30));
  const date = d.toLocaleDateString(tag, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString(tag, { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
  return `${tag} — ${date}, ${time} · ${(1234.5).toLocaleString(tag)}`;
}

/** Time zones, currencies and formats to pick from, always including the current ones. */
export function localeOptions(current: { timeZone: string; currency: string; locale: string }) {
  const timeZones = Intl.supportedValuesOf("timeZone");
  if (!timeZones.includes(current.timeZone)) timeZones.unshift(current.timeZone);
  const names = new Intl.DisplayNames(["en"], { type: "currency" });
  const currencies = Intl.supportedValuesOf("currency").map((code) => ({ code, name: names.of(code) ?? code }));
  const locales = (LOCALES.includes(current.locale) ? LOCALES : [current.locale, ...LOCALES]).map((tag) => ({
    tag,
    example: localeExample(tag),
  }));
  return { timeZones, currencies, locales };
}
