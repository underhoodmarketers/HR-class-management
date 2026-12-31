import "server-only";
import { AsyncLocalStorage } from "async_hooks";
import { headers } from "next/headers";
import postgres from "postgres";

/**
 * One app, many schools. Every school's data lives in its own Postgres
 * schema (Holistic Rhythm's is "public"), and platform.schools maps each
 * web address to its school. A request's school comes from the address it
 * was made on; background work (daily jobs, scripts) names it explicitly
 * with runAsSchool().
 */
export type School = {
  id: number;
  slug: string;
  name: string;
  dbSchema: string;
  domains: string[];
  active: boolean;
  listed: boolean;
  setupTokenHash: string | null;
  emailFromAddress: string | null;
  stripeSecretKey: string | null;
  stripePublishableKey: string | null;
  stripeWebhookSecret: string | null;
};

export class SchoolNotFoundError extends Error {
  constructor(host: string | null) {
    super(`No school is set up for ${host ?? "this address"}.`);
    this.name = "SchoolNotFoundError";
  }
}

const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

// ---------- registry connection (never scoped to a school) ----------

const globalForRegistry = globalThis as unknown as { registrySql?: ReturnType<typeof postgres> };
/** The registry connection (platform schema), for the Platform dashboard. Not scoped to a school. */
export function registrySql() {
  if (!globalForRegistry.registrySql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set.");
    globalForRegistry.registrySql = postgres(url, { max: 2, idle_timeout: 20 });
  }
  return globalForRegistry.registrySql;
}

type Row = {
  id: number;
  slug: string;
  name: string;
  db_schema: string;
  domains: string[];
  active: boolean;
  listed: boolean;
  setup_token_hash: string | null;
  email_from_address: string | null;
  stripe_secret_key: string | null;
  stripe_publishable_key: string | null;
  stripe_webhook_secret: string | null;
};

const toSchool = (r: Row): School => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  dbSchema: r.db_schema,
  domains: r.domains ?? [],
  active: r.active,
  listed: r.listed,
  setupTokenHash: r.setup_token_hash,
  emailFromAddress: r.email_from_address,
  stripeSecretKey: r.stripe_secret_key,
  stripePublishableKey: r.stripe_publishable_key,
  stripeWebhookSecret: r.stripe_webhook_secret,
});

// The registry is small and rarely changes: keep it in memory briefly.
const TTL_MS = 30_000;
let cached: { at: number; schools: School[] } | null = null;
let loading: Promise<School[]> | null = null;

async function loadSchools(force = false): Promise<School[]> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached.schools;
  if (!loading) {
    loading = (async () => {
      try {
        const rows = await registrySql()<Row[]>`select * from platform.schools order by id`;
        const schools = rows.map(toSchool).filter((s) => SCHEMA_NAME.test(s.dbSchema));
        cached = { at: Date.now(), schools };
        return schools;
      } finally {
        loading = null;
      }
    })();
  }
  return loading;
}

/** Drops the in-memory registry so the next lookup re-reads it (after edits). */
export function forgetSchools() {
  cached = null;
}

export async function allSchools(): Promise<School[]> {
  return loadSchools();
}

// ---------- which school is this? ----------

const schoolContext = new AsyncLocalStorage<School>();

/** Runs `fn` as `school` — for daily jobs and scripts that aren't a web request. */
export function runAsSchool<T>(school: School, fn: () => PromiseLike<T> | T): Promise<T> {
  // Awaited inside the context: database queries are lazy (they run when
  // awaited), so returning one unawaited would run it outside this school.
  return schoolContext.run(school, async () => await fn());
}

/** The address this request was made on, lower-case, without a port. Null outside a request. */
export function requestHost(): string | null {
  try {
    const h = headers();
    const host = h.get("x-forwarded-host") || h.get("host");
    return host ? host.split(",")[0].trim().toLowerCase().replace(/:\d+$/, "") : null;
  } catch {
    return null;
  }
}

const isLocalHost = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

/**
 * Addresses that show the school finder instead of a school (the address
 * the phone app opens), from PLATFORM_HOSTS, comma-separated.
 */
export function platformHosts(): string[] {
  return (process.env.PLATFORM_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function isPlatformHost(host: string | null): boolean {
  return host !== null && platformHosts().includes(host);
}

/**
 * The school a web address belongs to:
 * 1. an exact match in a school's domains, or
 * 2. <slug>.<a platform host> (e.g. starlight.myschoolapp.com), or
 * 3. <slug>.localhost in development, and plain localhost →
 *    DEV_SCHOOL_SLUG (default: holistic-rhythm), else
 * 4. the original school (schema "public") for any other address.
 */
function matchHost(schools: School[], host: string): School | null {
  const active = schools.filter((s) => s.active);
  const exact = active.find((s) => s.domains.includes(host));
  if (exact) return exact;
  for (const base of [...platformHosts(), ...(process.env.NODE_ENV !== "production" ? ["localhost"] : [])]) {
    if (host.endsWith(`.${base}`)) {
      const slug = host.slice(0, -(base.length + 1));
      const bySlug = active.find((s) => s.slug === slug);
      if (bySlug) return bySlug;
    }
  }
  if (isLocalHost(host) && process.env.NODE_ENV !== "production") {
    const slug = process.env.DEV_SCHOOL_SLUG || "holistic-rhythm";
    return active.find((s) => s.slug === slug) ?? null;
  }
  // A suspended school's own address must never show another school.
  if (schools.some((s) => !s.active && s.domains.includes(host))) return null;
  // An unlisted subdomain of the platform's address is a mistyped school.
  if ([...platformHosts(), "localhost"].some((base) => host === base || host.endsWith(`.${base}`))) return null;
  // Any other address reaching this app (a Vercel alias, an old link) is
  // the original school's, so its site never breaks over a missing entry.
  // STRICT_SCHOOL_HOSTS=1 turns this off.
  if (process.env.STRICT_SCHOOL_HOSTS === "1") return null;
  return active.find((s) => isHomeSchool(s)) ?? null;
}

/** The current school, or null on an address that isn't a school. */
export async function currentSchoolOrNull(): Promise<School | null> {
  const fromContext = schoolContext.getStore();
  if (fromContext) return fromContext;
  const host = requestHost();
  if (!host) return null;
  let match = matchHost(await loadSchools(), host);
  // A school added moments ago may not be in memory yet.
  if (!match) match = matchHost(await loadSchools(true), host);
  if (match) lastKnown.set(host, match);
  return match;
}

/** The current school. Throws SchoolNotFoundError on an address that isn't one. */
export async function currentSchool(): Promise<School> {
  const school = await currentSchoolOrNull();
  if (!school) throw new SchoolNotFoundError(requestHost());
  return school;
}

// For code that can't wait (date and money formatting): the school this
// request resolved to, once something has looked it up.
const lastKnown = new Map<string, School>();
export function currentSchoolSync(): School | null {
  const fromContext = schoolContext.getStore();
  if (fromContext) return fromContext;
  const host = requestHost();
  return host ? lastKnown.get(host) ?? null : null;
}

/** Holistic Rhythm's own copy — the one that keeps using the original environment settings. */
export const isHomeSchool = (s: Pick<School, "dbSchema">) => s.dbSchema === "public";

/** The school's main web address, for links in emails and Stripe. */
export function schoolBaseUrl(school: School): string {
  const host = requestHost();
  // This request's own address, if it's this school's (keeps dev ports right).
  const hostIsThisSchool = host !== null && cached !== null && matchHost(cached.schools, host)?.id === school.id;
  if (host && !isPlatformHost(host) && hostIsThisSchool) {
    return `${isLocalHost(host) || host.endsWith(".localhost") ? "http" : "https"}://${host}${
      isLocalHost(host) || host.endsWith(".localhost") ? `:${process.env.PORT || 3000}` : ""
    }`;
  }
  if (isHomeSchool(school) && process.env.NEXT_PUBLIC_BASE_URL) return process.env.NEXT_PUBLIC_BASE_URL;
  if (school.domains[0]) return `https://${school.domains[0]}`;
  const base = platformHosts()[0];
  if (base) {
    const local = base === "localhost" || base.endsWith(".localhost");
    return local ? `http://${school.slug}.${base}:${process.env.PORT || 3000}` : `https://${school.slug}.${base}`;
  }
  return process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";
}

/** Runs `fn` once per active school (daily jobs). Errors in one school don't stop the others. */
export async function forEachSchool<T>(fn: (school: School) => Promise<T>): Promise<{ school: string; result?: T; error?: string }[]> {
  const out: { school: string; result?: T; error?: string }[] = [];
  for (const school of (await loadSchools(true)).filter((s) => s.active)) {
    try {
      out.push({ school: school.slug, result: await runAsSchool(school, () => fn(school)) });
    } catch (e) {
      out.push({ school: school.slug, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/** Updates one school's registry row (a school's own admin editing its own settings). */
export async function updateSchoolRow(
  id: number,
  values: Partial<Pick<Row, "email_from_address" | "stripe_secret_key" | "stripe_publishable_key" | "stripe_webhook_secret" | "setup_token_hash" | "name">>
) {
  const sql = registrySql();
  const keys = Object.keys(values) as (keyof typeof values)[];
  if (keys.length === 0) return;
  await sql`update platform.schools set ${sql(values as never, keys as never)} where id = ${id}`;
  forgetSchools();
}

/** The current school's main web address. */
export async function currentBaseUrl(): Promise<string> {
  return schoolBaseUrl(await currentSchool());
}
