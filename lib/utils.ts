export function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

/**
 * The school's time zone, currency and number format. Chosen in Admin →
 * Settings (studio_settings.timezone / currency / locale); these
 * environment variables are only the fallback before a school picks:
 *   NEXT_PUBLIC_STUDIO_TZ   IANA time zone, e.g. "America/New_York"
 *   NEXT_PUBLIC_CURRENCY    ISO code, e.g. "USD", "CAD", "GBP"
 *   NEXT_PUBLIC_LOCALE      number/date format, e.g. "en-US", "en-GB"
 *
 * On the server, lib/settings.ts calls setServerStudioLocale() whenever it
 * loads the settings (every page, guard, cron and webhook does). In the
 * browser, app/layout.tsx writes the same values to window.__STUDIO_LOCALE__
 * before the app hydrates. Several schools share one server, so the server
 * keeps one value per school and asks lib/tenant.ts which school the
 * current request is for.
 */
export type StudioLocale = { timeZone: string; currency: string; locale: string };

export const ENV_STUDIO_LOCALE: StudioLocale = {
  timeZone: process.env.NEXT_PUBLIC_STUDIO_TZ || "America/Chicago",
  currency: (process.env.NEXT_PUBLIC_CURRENCY || "USD").toUpperCase(),
  locale: process.env.NEXT_PUBLIC_LOCALE || "en-US",
};

declare global {
  interface Window {
    __STUDIO_LOCALE__?: StudioLocale;
  }
}

const serverLocales = new Map<string, StudioLocale>();
let currentSchoolKey: () => string | null = () => null;

/** Server only: lib/settings.ts tells us how to find the current school. */
export function setSchoolKeyResolver(fn: () => string | null) {
  currentSchoolKey = fn;
}

/** Server only: called by lib/settings.ts with a school's saved choices. */
export function setServerStudioLocale(schoolKey: string, l: StudioLocale) {
  serverLocales.set(schoolKey, l);
}

export function studioLocale(): StudioLocale {
  if (typeof window !== "undefined" && window.__STUDIO_LOCALE__) return window.__STUDIO_LOCALE__;
  const key = currentSchoolKey();
  return (key && serverLocales.get(key)) || ENV_STUDIO_LOCALE;
}
/** The school's IANA time zone, e.g. "America/Chicago". */
export const studioTz = () => studioLocale().timeZone;
/** The school's currency code, e.g. "USD". */
export const currencyCode = () => studioLocale().currency;
/** The school's number/date format, e.g. "en-US". */
export const localeCode = () => studioLocale().locale;

export function formatMoney(cents: number) {
  return (cents / 100).toLocaleString(localeCode(), {
    style: "currency",
    currency: currencyCode(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  });
}

// Stripe's standard US card rate.
const STRIPE_PERCENT = 0.029;
const STRIPE_FIXED_CENTS = 30;

/**
 * The surcharge (in cents) to add on top of baseCents so that, after
 * Stripe's cut on the *total* charged amount, we still net exactly
 * baseCents. Rounds up so we never net slightly under.
 */
export function stripeFeeCents(baseCents: number): number {
  const grossedUp = Math.ceil((baseCents + STRIPE_FIXED_CENTS) / (1 - STRIPE_PERCENT));
  return grossedUp - baseCents;
}

/*
 * Servers run in UTC, so every date shown to a human — and every wall-clock
 * time typed in by one — must be interpreted in the studio's timezone
 * (studioTz() above), never the server's.
 */

/** Wall-clock parts of an instant, as seen in a time zone (default: the studio's). */
export function zonedParts(d: Date, timeZone: string = studioTz()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(d);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    // Intl can emit "24" for midnight in hour12:false mode.
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

const studioParts = (d: Date) => zonedParts(d);

/** Offset (ms) between a time zone and UTC at a given instant. */
function zoneOffsetMs(d: Date, timeZone: string) {
  const p = zonedParts(d, timeZone);
  return (
    Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
    d.getTime()
  );
}

/**
 * Converts "2026-08-10T19:30" typed by Pre into the correct UTC instant,
 * treating it as studio wall-clock time. Two passes settle DST boundaries.
 */
export function fromStudioTime(localValue: string): Date {
  return fromZonedTime(localValue, studioTz());
}

/** "2026-08-10T19:30" as wall-clock time in a given time zone → UTC instant. */
export function fromZonedTime(localValue: string, timeZone: string): Date {
  const naive = Date.parse(`${localValue}:00Z`);
  if (Number.isNaN(naive)) return new Date(NaN);
  let ts = naive - zoneOffsetMs(new Date(naive), timeZone);
  ts = naive - zoneOffsetMs(new Date(ts), timeZone);
  return new Date(ts);
}

/** Same wall-clock time N weeks later, staying correct across DST changes. */
export function addStudioWeeks(d: Date, weeks: number): Date {
  const p = studioParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  const shifted = new Date(
    Date.UTC(p.year, p.month - 1, p.day) + weeks * 7 * 86400000
  );
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  return fromStudioTime(
    `${y}-${pad(m)}-${pad(day)}T${pad(p.hour)}:${pad(p.minute)}`
  );
}

/** Same wall-clock time N days later in studio time. */
export function addStudioDays(d: Date, days: number): Date {
  if (days === 0) return d;
  const p = studioParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  const shifted = new Date(
    Date.UTC(p.year, p.month - 1, p.day) + days * 86400000
  );
  return fromStudioTime(
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
      shifted.getUTCDate()
    )}T${pad(p.hour)}:${pad(p.minute)}`
  );
}

/** Hour and minute of an instant, in studio time. */
export function studioClock(d: Date) {
  const p = studioParts(d);
  return { hour: p.hour, minute: p.minute };
}

/** Keeps the date, replaces the time-of-day, in studio time. */
export function withStudioClock(d: Date, hour: number, minute: number): Date {
  const p = studioParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return fromStudioTime(
    `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(hour)}:${pad(minute)}`
  );
}

/** Day-of-week (0=Sun) in the studio's timezone. */
export function studioWeekday(d: Date): number {
  const p = studioParts(d);
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
}

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Renders the weekly slots a customer picked at checkout, e.g. "Mon @ Frisco, Wed @ Frisco". */
export function formatAttendanceSlots(
  slots: { locationId: number; weekday: number }[],
  locationNames: Record<number, string>
): string {
  return slots
    .map((s) => `${WEEKDAY_LABELS[s.weekday] ?? "?"} @ ${locationNames[s.locationId] ?? "studio"}`)
    .join(", ");
}

/** "yyyy-mm-dd" calendar date of an instant, in studio time. */
export function studioDateKey(d: Date): string {
  const p = studioParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Whole calendar days from today until an instant, in studio time (negative if past). */
export function daysUntil(d: Date): number {
  const toUtcMidnight = (key: string) => {
    const [y, m, day] = key.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  };
  const dayMs = 24 * 60 * 60 * 1000;
  return Math.round(
    (toUtcMidnight(studioDateKey(d)) - toUtcMidnight(studioDateKey(new Date()))) / dayMs
  );
}

/** The stored status only changes when an admin edits it or the expiry cron
 * runs — so a membership can sit at stored status "active" past its end
 * date until then. Derive what's actually true from the dates instead of
 * trusting the stored column verbatim. */
export function displayMembershipStatus(
  status: string,
  endsAt: Date,
  frozenAt: Date | null
): string {
  if (frozenAt) return "frozen";
  if (status === "active" && new Date().getTime() >= endsAt.getTime()) return "expired";
  return status;
}

export function formatDay(d: Date) {
  return d.toLocaleDateString(localeCode(), {
    timeZone: studioTz(),
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function formatTime(d: Date) {
  return d.toLocaleTimeString(localeCode(), {
    timeZone: studioTz(),
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDateTimeLocalValue(d: Date) {
  // yyyy-MM-ddThh:mm for <input type="datetime-local">, in studio time.
  const p = studioParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(
    p.minute
  )}`;
}

export function parseMonthKey(value: string | undefined, fallback: string) {
  return value && /^\d{4}-\d{2}$/.test(value) ? value : fallback;
}

export function shiftMonthKey(monthKey: string, delta: number) {
  const [y, m] = monthKey.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

/**
 * Parses a pasted date string in common formats (yyyy-mm-dd, mm/dd/yyyy,
 * mm-dd-yyyy, or a human-readable string like "August 2, 2026") into the
 * "yyyy-mm-dd" value a native `<input type="date">` needs. Native date
 * inputs don't reliably accept pasted text, so callers use this to handle
 * paste events themselves. Returns null if the text isn't a recognizable
 * date.
 */
export function parseFlexibleDate(text: string): string | null {
  const trimmed = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const mdy = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (mdy) {
    const [, m, d, y] = mdy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return null;
}

/** Calendar-day arithmetic on a "yyyy-mm-dd" key — no timezone involved. */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  const ny = date.getUTCFullYear();
  const nm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const nd = String(date.getUTCDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

/** Whole days between two "yyyy-mm-dd" keys (to - from), no timezone involved. */
export function daysBetweenDateKeys(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86400000);
}

export function monthLabel(monthKey: string) {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Day + month only, no year or age — for views that shouldn't see either. */
export function formatBirthday(dob: string | null) {
  if (!dob) return "—";
  const [y, m, d] = dob.split("-").map(Number);
  if (!y || !m || !d) return dob;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** True if a "yyyy-mm-dd" dob's month+day match today, in studio time. */
export function isBirthdayToday(dob: string): boolean {
  const [, m, d] = dob.split("-").map(Number);
  const today = studioDateKey(new Date());
  const [, tm, td] = today.split("-").map(Number);
  return m === tm && d === td;
}

/** Days (studio time) until dob's next month/day occurrence, 0 if today. */
export function daysUntilBirthday(dob: string): number {
  const [, m, d] = dob.split("-").map(Number);
  const todayKey = studioDateKey(new Date());
  const [ty] = todayKey.split("-").map(Number);
  const toUtcMidnight = (y: number, mo: number, day: number) => Date.UTC(y, mo - 1, day);
  const dayMs = 24 * 60 * 60 * 1000;
  const todayUtc = toUtcMidnight(...(todayKey.split("-").map(Number) as [number, number, number]));
  let next = toUtcMidnight(ty, m, d);
  if (next < todayUtc) next = toUtcMidnight(ty + 1, m, d);
  return Math.round((next - todayUtc) / dayMs);
}

export function formatDob(dob: string | null) {
  if (!dob) return "—";
  // dob is stored as a plain "yyyy-mm-dd" date with no timezone.
  const [y, m, d] = dob.split("-").map(Number);
  if (!y || !m || !d) return dob;
  const label = new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const today = new Date();
  let age = today.getFullYear() - y;
  const hadBirthday =
    today.getMonth() + 1 > m || (today.getMonth() + 1 === m && today.getDate() >= d);
  if (!hadBirthday) age -= 1;
  return `${label} (${age})`;
}
