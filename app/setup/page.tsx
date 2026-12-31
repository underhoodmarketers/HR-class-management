import { notFound } from "next/navigation";
import { isSetupComplete, setupTokenOk } from "@/lib/setup";
import { stripeConfigured } from "@/lib/stripe";
import { ENV_STUDIO_LOCALE } from "@/lib/utils";
import { localeOptions } from "@/lib/localeOptions";
import SetupForm from "@/components/SetupForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up your school" };

/**
 * First-run setup for a school's new copy of the app. Gone for good once an
 * admin exists; needs ?token=<SETUP_TOKEN> until then.
 */
export default async function SetupPage({ searchParams }: { searchParams: { token?: string } }) {
  if (await isSetupComplete()) notFound();
  const tokenOk = await setupTokenOk(searchParams.token);

  return (
    <main className="min-h-screen bg-cream px-6 py-12">
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="font-display text-3xl font-600">Set up your school</h1>
        {tokenOk ? (
          <>
            <p className="mt-1 text-sm text-ink/50">
              A few details to get started. You can change all of this later in Settings.
            </p>
            <div className="mt-8">
              <SetupForm
                token={searchParams.token!}
                stripeReady={(await stripeConfigured())}
                defaults={ENV_STUDIO_LOCALE}
                options={localeOptions(ENV_STUDIO_LOCALE)}
              />
            </div>
          </>
        ) : (
          <div className="card mt-6 p-6 text-sm text-ink/60">
            This page needs the setup link you were sent. If you don&apos;t have it, ask whoever created your
            school&apos;s app for it.
          </div>
        )}
      </div>
    </main>
  );
}
