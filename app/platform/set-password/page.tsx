import { platformSetPassword } from "@/app/actions/platform";
import { adminForSetupToken } from "@/lib/platformAuth";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  short: "Use at least 12 characters.",
  mismatch: "The two passwords don't match.",
};

export default async function SetPlatformPassword({ searchParams }: { searchParams: { token?: string; error?: string } }) {
  const token = searchParams.token ?? "";
  const admin = await adminForSetupToken(token);
  if (!admin) {
    return (
      <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5 text-center">
        <h1 className="font-display text-2xl font-600">Link expired</h1>
        <p className="mt-2 text-sm text-ink/60">This link has expired or was already used. Ask for a new one.</p>
      </main>
    );
  }
  const error = searchParams.error ? errors[searchParams.error] : null;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5">
      <h1 className="font-display text-3xl font-600">Set your password</h1>
      <p className="mt-1 text-sm text-ink/60">
        For the Platform account <span className="font-600">{admin.email}</span>.
      </p>
      {error ? <p className="mt-4 rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p> : null}
      <form action={platformSetPassword} className="mt-6 space-y-3">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="email" value={admin.email} autoComplete="username" />
        <div>
          <label className="label">New password (12+ characters)</label>
          <input name="password" type="password" minLength={12} autoComplete="new-password" required className="input" />
        </div>
        <div>
          <label className="label">Type it again</label>
          <input name="password2" type="password" minLength={12} autoComplete="new-password" required className="input" />
        </div>
        <SubmitButton className="btn-primary w-full">Save and sign in</SubmitButton>
      </form>
    </main>
  );
}
