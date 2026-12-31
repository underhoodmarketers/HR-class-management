import { requirePlatformAdmin } from "@/lib/platformAuth";
import { registrySql } from "@/lib/tenant";
import PlatformShell, { ago } from "@/components/platform/PlatformShell";

export const dynamic = "force-dynamic";

/** Everything done on the Platform dashboard (sign-ins, schools created, suspended…). */
export default async function PlatformActivity() {
  const session = await requirePlatformAdmin();
  const rows = await registrySql()<
    { id: number; admin_email: string; action: string; school_slug: string | null; created_at: Date }[]
  >`select id, admin_email, action, school_slug, created_at from platform.audit_logs
    where action <> 'enter_token_used' order by created_at desc limit 200`;
  return (
    <PlatformShell email={session.email}>
      <h1 className="mb-6 font-display text-3xl font-600">Activity</h1>
      <ul className="divide-y divide-ink/5 rounded-2xl bg-white text-sm shadow-card">
        {rows.map((r) => (
          <li key={r.id} className="flex justify-between gap-3 px-5 py-3">
            <span>
              <span className="font-600">{r.admin_email}</span>{" "}
              <span className="text-ink/60">{r.action.replaceAll("_", " ")}</span>
              {r.school_slug ? <span className="text-ink/40"> · {r.school_slug}</span> : null}
            </span>
            <span className="shrink-0 text-xs text-ink/40">{ago(r.created_at)}</span>
          </li>
        ))}
        {rows.length === 0 ? <li className="px-5 py-6 text-center text-ink/50">Nothing yet.</li> : null}
      </ul>
    </PlatformShell>
  );
}
