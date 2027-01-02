import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { reviews } from "@/db/schema";
import { requireAdmin } from "@/lib/guards";
import { getSettings } from "@/lib/settings";
import { formatDay } from "@/lib/utils";
import { saveReviewLinks, setReviewHidden } from "@/app/actions/reviews";
import { fullReviewText } from "@/lib/reviews";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  link: "One of those links doesn't look right. Paste the full address, starting with https://",
  handle: "That Instagram handle doesn't look right (letters, numbers, dots and underscores).",
  reason: "Say why you're hiding it (e.g. offensive language, personal details, not about the studio).",
  settings: "Save your studio settings first.",
};
const saved: Record<string, string> = {
  links: "Links saved. The customer review page uses them now.",
  hidden: "Hidden from the website.",
  shown: "Showing on the website again.",
};

const stars = (n: number) => "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n);

export default async function AdminReviews({ searchParams }: { searchParams: { error?: string; saved?: string } }) {
  await requireAdmin();
  const [rows, settings] = await Promise.all([
    db.query.reviews.findMany({ with: { user: { columns: { id: true, name: true } } }, orderBy: [desc(reviews.createdAt)] }),
    getSettings(),
  ]);
  const avg = rows.length ? rows.reduce((a, r) => a + r.rating, 0) / rows.length : 0;
  const onSite = rows.filter((r) => r.allowOnWebsite && !r.hidden).length;
  const count = (p: string) => rows.filter((r) => r.sharedTo.includes(p)).length;

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="font-display text-3xl font-600">Reviews</h1>
        <p className="text-sm text-ink/50">
          Customers write these under <strong>Review us</strong> in their portal. {rows.length} review{rows.length === 1 ? "" : "s"}
          {rows.length ? ` · average ${avg.toFixed(1)} ★ · ${onSite} on the website` : ""}
          {rows.length ? ` · opened Google ${count("google")}, Facebook ${count("facebook")}, Yelp ${count("yelp")}, Instagram ${count("instagram")}` : ""}
        </p>
      </div>

      {searchParams.error && errors[searchParams.error] ? (
        <p className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{errors[searchParams.error]}</p>
      ) : searchParams.saved && saved[searchParams.saved] ? (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{saved[searchParams.saved]}</p>
      ) : null}

      <form action={saveReviewLinks} className="card space-y-4 p-6">
        <div>
          <h2 className="font-700">Where to ask customers to post</h2>
          <p className="text-xs text-ink/50">After writing a review, customers see a &ldquo;Copy &amp; open&rdquo; button for each link here. Leave one blank to hide its button.</p>
        </div>
        <div>
          <label className="label">Google review link</label>
          <input name="googleReviewUrl" defaultValue={settings.googleReviewUrl ?? ""} placeholder="https://g.page/r/…/review" className="input" />
          <p className="mt-1 text-xs text-ink/40">Google Business Profile → &ldquo;Ask for reviews&rdquo; → copy the link.</p>
        </div>
        <div>
          <label className="label">Facebook reviews link</label>
          <input name="facebookReviewUrl" defaultValue={settings.facebookReviewUrl ?? ""} placeholder="https://www.facebook.com/yourpage/reviews" className="input" />
        </div>
        <div>
          <label className="label">Yelp page link</label>
          <input name="yelpUrl" defaultValue={settings.yelpUrl ?? ""} placeholder="https://www.yelp.com/biz/…" className="input" />
          <p className="mt-1 text-xs text-amber-700">Yelp&apos;s rules don&apos;t allow businesses to ask for reviews, and it may filter reviews it thinks were requested. Leave blank to skip Yelp.</p>
        </div>
        <div>
          <label className="label">Instagram handle (to be tagged)</label>
          <input name="instagramHandle" defaultValue={settings.instagramHandle ? `@${settings.instagramHandle}` : ""} placeholder="@yourstudio" className="input" />
        </div>
        <button className="btn-primary w-full">Save links</button>
      </form>

      <section className="space-y-3">
        <h2 className="font-700">All reviews</h2>
        <p className="text-xs text-ink/50">
          Every rating shows on the website when the customer allows it. Hide one only for its content (offensive language,
          personal details, not about the studio), never because of its rating.
        </p>
        {rows.length === 0 ? (
          <p className="card p-6 text-sm text-ink/50">No reviews yet.</p>
        ) : (
          rows.map((r) => (
            <div key={r.id} className="card space-y-2 p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm">
                  <span className="text-amber-500">{stars(r.rating)}</span>{" "}
                  <Link href={`/admin/customers/${r.user.id}`} className="font-semibold text-magenta-deep hover:underline">{r.user.name}</Link>{" "}
                  <span className="text-xs text-ink/40">as &ldquo;{r.displayName}&rdquo; · {formatDay(r.updatedAt)}</span>
                </p>
                <span className="text-xs text-ink/50">
                  {r.hidden ? `Hidden: ${r.hiddenReason}` : r.allowOnWebsite ? "On website" : "Not for website (customer's choice)"}
                </span>
              </div>
              <p className="whitespace-pre-line text-sm text-ink/80">{fullReviewText(r)}</p>
              {r.sharedTo.length ? <p className="text-xs text-ink/40">Opened: {r.sharedTo.join(", ")}</p> : null}
              {r.allowOnWebsite ? (
                <form action={setReviewHidden} className="flex flex-wrap gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="hidden" value={r.hidden ? "0" : "1"} />
                  {r.hidden ? null : <input name="reason" placeholder="Reason for hiding" className="input flex-1 text-xs" />}
                  <button className="rounded-full px-3 py-1 text-xs font-600 text-magenta hover:bg-blush">
                    {r.hidden ? "Show on website" : "Hide from website"}
                  </button>
                </form>
              ) : null}
            </div>
          ))
        )}
      </section>
    </div>
  );
}
