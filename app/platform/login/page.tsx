import { redirect } from "next/navigation";
import { platformLogin } from "@/app/actions/platform";
import { getPlatformSession } from "@/lib/platformAuth";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  invalid: "That email and password don't match.",
  locked: "Too many wrong tries — wait 15 minutes, then try again.",
  link: "That link has expired or was already used. Ask for a new one.",
};

export default async function PlatformLogin({ searchParams }: { searchParams: { error?: string } }) {
  if (await getPlatformSession()) redirect("/platform");
  const error = searchParams.error ? errors[searchParams.error] : null;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5">
      <h1 className="font-display text-3xl font-600">Platform</h1>
      <p className="mt-1 text-sm text-ink/60">Sign in to manage every school.</p>
      {error ? <p className="mt-4 rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p> : null}
      <form action={platformLogin} className="mt-6 space-y-3">
        <div>
          <label className="label">Email</label>
          <input name="email" type="email" autoComplete="username" required className="input" />
        </div>
        <div>
          <label className="label">Password</label>
          <input name="password" type="password" autoComplete="current-password" required className="input" />
        </div>
        <SubmitButton className="btn-primary w-full">Sign in</SubmitButton>
      </form>
    </main>
  );
}
