import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Serves the school's uploaded logo (stored as a data: URL in settings). */
export async function GET() {
  const { logoDataUrl } = await getSettings();
  const m = logoDataUrl && /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,(.+)$/.exec(logoDataUrl);
  if (!m) return new Response("No logo", { status: 404 });
  return new Response(Buffer.from(m[2], "base64"), {
    headers: {
      "Content-Type": m[1],
      "Cache-Control": "public, max-age=300",
      // SVGs can carry scripts; never let one run as a page.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
