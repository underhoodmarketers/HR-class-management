"use client";

import { useState } from "react";
import { useFormState } from "react-dom";
import { saveSettingsAction, type SettingsResult } from "@/app/actions/settings";
import { SubmitButton } from "./SubmitButton";
import type { StudioSettings } from "@/db/schema";

const MAX_BYTES = 300 * 1024;

/**
 * Prepares a raster logo in the browser:
 *  1. makes a plain background transparent — the colour of the corners,
 *     flood-filled inward from the edges only, so white inside the logo
 *     is kept (skipped when the image already has transparency);
 *  2. trims the empty border, so the artwork fills the logo spot;
 *  3. shrinks it (max 800px wide, WebP or PNG) to fit under 300 KB.
 * SVGs are left as they are.
 */
async function prepareLogo(file: File): Promise<{ file: File; trimmed: boolean }> {
  if (file.type === "image/svg+xml") return { file, trimmed: false };
  const bitmap = await createImageBitmap(file);
  const W = bitmap.width;
  const H = bitmap.height;
  const src = document.createElement("canvas");
  src.width = W;
  src.height = H;
  const ctx = src.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;

  let hasAlpha = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { hasAlpha = true; break; }

  if (!hasAlpha) {
    // Background = top-left corner colour, if all four corners agree.
    const at = (x: number, y: number) => (y * W + x) * 4;
    const bg = [d[0], d[1], d[2]];
    const near = (i: number) =>
      Math.abs(d[i] - bg[0]) < 24 && Math.abs(d[i + 1] - bg[1]) < 24 && Math.abs(d[i + 2] - bg[2]) < 24;
    const corners = [at(W - 1, 0), at(0, H - 1), at(W - 1, H - 1)];
    if (corners.every(near)) {
      const seen = new Uint8Array(W * H);
      const stack: number[] = [];
      for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x);
      for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
      while (stack.length) {
        const p = stack.pop()!;
        if (seen[p]) continue;
        seen[p] = 1;
        if (!near(p * 4)) continue;
        d[p * 4 + 3] = 0;
        const x = p % W;
        if (x > 0) stack.push(p - 1);
        if (x < W - 1) stack.push(p + 1);
        if (p >= W) stack.push(p - W);
        if (p < W * (H - 1)) stack.push(p + W);
      }
      ctx.putImageData(img, 0, 0);
    }
  }

  // Trim to the visible pixels, with a small margin.
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (d[(y * W + x) * 4 + 3] > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { file, trimmed: false }; // nothing visible: leave it
  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.03);
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(W - 1, maxX + pad);
  maxY = Math.min(H - 1, maxY + pad);
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const trimmed = cw < W * 0.95 || ch < H * 0.95 || !hasAlpha;

  for (const width of [800, 600, 400]) {
    const scale = Math.min(1, width / cw);
    const out = document.createElement("canvas");
    out.width = Math.round(cw * scale);
    out.height = Math.round(ch * scale);
    out.getContext("2d")!.drawImage(src, minX, minY, cw, ch, 0, 0, out.width, out.height);
    for (const type of ["image/webp", "image/png"]) {
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, type, 0.92));
      if (blob && blob.type === type && blob.size <= MAX_BYTES) {
        const name = file.name.replace(/\.[^.]+$/, "") + (type === "image/webp" ? ".webp" : ".png");
        return { file: new File([blob], name, { type }), trimmed };
      }
    }
  }
  return { file, trimmed: false }; // still too big: the server explains the limit
}

export default function SettingsForm({
  settings,
  hasLogo,
  logoVersion,
  timeZone,
  currency,
  locale,
  timeZones,
  currencies,
  locales,
  upcomingClasses,
}: {
  settings: Omit<StudioSettings, "logoDataUrl" | "updatedAt">;
  hasLogo: boolean;
  logoVersion: number;
  /** The school's current choices (or the copy's defaults). */
  timeZone: string;
  currency: string;
  locale: string;
  timeZones: string[];
  currencies: { code: string; name: string }[];
  locales: { tag: string; example: string }[];
  upcomingClasses: number;
}) {
  const [state, action] = useFormState(saveSettingsAction, null as SettingsResult);
  const [brand, setBrand] = useState(settings.brandColor);
  const [accent, setAccent] = useState(settings.accentColor);
  const [logoNote, setLogoNote] = useState<string | null>(null);
  const [logoScale, setLogoScale] = useState(settings.logoScale ?? 100);
  const [tz, setTz] = useState(timeZone);
  const [cur, setCur] = useState(currency);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  async function onLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setLogoNote(null);
    setLogoPreview(null);
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(file.type)) {
      setLogoNote("Please pick a PNG, JPG, WebP or SVG image.");
      input.value = "";
      return;
    }
    try {
      const { file: small, trimmed } = await prepareLogo(file);
      if (small !== file) {
        const dt = new DataTransfer();
        dt.items.add(small);
        input.files = dt.files;
        setLogoNote(
          trimmed
            ? "Trimmed the empty space around your logo and made its background see-through."
            : `Resized from ${Math.round(file.size / 1024)} KB to ${Math.round(small.size / 1024)} KB.`
        );
      }
      if (small.size > MAX_BYTES) setLogoNote("This image is too large even after resizing. Try a smaller file.");
      setLogoPreview(URL.createObjectURL(small));
    } catch {
      setLogoNote("Couldn't read that image. Try a PNG or JPG.");
    }
  }

  return (
    <form action={action} className="space-y-6">
      <section className="card space-y-4 p-6">
        <h2 className="font-display text-xl font-600">School</h2>
        <div>
          <label className="label" htmlFor="name">School name</label>
          <input id="name" name="name" defaultValue={settings.name} required className="input" />
        </div>
        <div>
          <label className="label" htmlFor="tagline">Tagline (optional)</label>
          <input id="tagline" name="tagline" defaultValue={settings.tagline ?? ""} placeholder="e.g. Bollywood dance fitness" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="logo">Logo</label>
          {hasLogo ? (
            <div className="mb-2 flex items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/brand/logo?v=${logoVersion}`} alt="Current logo" className="h-12 w-auto rounded" />
              <label className="flex items-center gap-1.5 text-sm text-ink/60">
                <input type="checkbox" name="removeLogo" /> Remove logo
              </label>
            </div>
          ) : (
            <p className="mb-2 text-xs text-ink/50">No logo yet, so the school name is shown instead.</p>
          )}
          <input id="logo" name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={onLogoChange} className="text-sm" />
          {logoPreview ? (
            <div className="mt-2 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logoPreview} alt="New logo preview" className="h-14 w-auto rounded bg-cream p-1" />
              <span className="text-xs text-ink/50">New logo. Click “Save settings” to use it.</span>
            </div>
          ) : null}
          {logoNote ? <p className="mt-1 text-xs text-ink/60">{logoNote}</p> : null}
          <p className="mt-1 text-xs text-ink/40">PNG, JPG, WebP or SVG. Empty borders and plain backgrounds are removed automatically, and big images are resized.</p>
          {hasLogo || logoPreview ? (
            <div className="mt-4 rounded-xl border border-ink/10 p-4">
              <div className="flex items-center justify-between">
                <label className="label mb-0" htmlFor="logoScale">Logo size</label>
                <span className="text-xs text-ink/50">{logoScale}%</span>
              </div>
              <input
                id="logoScale"
                name="logoScale"
                type="range"
                min={50}
                max={200}
                step={5}
                value={logoScale}
                onChange={(e) => setLogoScale(Number(e.target.value))}
                className="mt-2 w-full accent-magenta"
              />
              <div className="mt-1 flex justify-between text-[11px] text-ink/40">
                <button type="button" onClick={() => setLogoScale(75)}>Smaller</button>
                <button type="button" onClick={() => setLogoScale(100)}>Default</button>
                <button type="button" onClick={() => setLogoScale(150)}>Larger</button>
              </div>
              <p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-ink/40">Preview: side menu</p>
              <div className="mt-1 w-[200px] overflow-hidden rounded-lg border border-ink/5 bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={logoPreview ?? `/brand/logo?v=${logoVersion}`}
                  alt="Logo at the chosen size"
                  style={{ height: Math.round((80 * logoScale) / 100) }}
                  className="w-auto max-w-full object-contain"
                />
              </div>
            </div>
          ) : (
            <input type="hidden" name="logoScale" value={logoScale} />
          )}
        </div>
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="font-display text-xl font-600">Colours</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <ColorField name="brandColor" label="Main colour" hint="Buttons, links and highlights" value={brand} onChange={setBrand} />
          <ColorField name="accentColor" label="Accent colour" hint="The warm end of the gradient" value={accent} onChange={setAccent} />
        </div>
        <div>
          <p className="label">Preview</p>
          <div className="flex flex-wrap items-center gap-3">
            <span
              className="inline-flex rounded-full px-5 py-2.5 text-sm font-semibold text-white"
              style={{ background: `linear-gradient(120deg, ${accent} 0%, ${brand} 70%)` }}
            >
              Book a class
            </span>
            <span className="text-sm font-semibold" style={{ color: brand }}>A link in your colour</span>
          </div>
        </div>
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="font-display text-xl font-600">Contact and email</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="contactEmail">Contact email</label>
            <input id="contactEmail" name="contactEmail" type="email" defaultValue={settings.contactEmail ?? ""} className="input" />
          </div>
          <div>
            <label className="label" htmlFor="contactPhone">Contact phone</label>
            <input id="contactPhone" name="contactPhone" type="tel" defaultValue={settings.contactPhone ?? ""} className="input" />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="websiteUrl">Website</label>
            <input id="websiteUrl" name="websiteUrl" defaultValue={settings.websiteUrl ?? ""} placeholder="https://yourschool.com" className="input" />
          </div>
          <div>
            <label className="label" htmlFor="emailFromName">Emails come from</label>
            <input id="emailFromName" name="emailFromName" defaultValue={settings.emailFromName ?? ""} placeholder={settings.name} className="input" />
          </div>
          <div>
            <label className="label" htmlFor="replyToEmail">Customer replies go to</label>
            <input id="replyToEmail" name="replyToEmail" type="email" defaultValue={settings.replyToEmail ?? ""} className="input" />
          </div>
        </div>
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="font-display text-xl font-600">How your school runs</h2>
        <div>
          <label className="label" htmlFor="instructorRate">Default instructor pay per class ({currency})</label>
          <input
            id="instructorRate"
            name="instructorRate"
            type="number"
            min={0}
            step="0.01"
            defaultValue={(settings.instructorRateCents / 100).toFixed(2)}
            className="input w-40"
          />
          <p className="mt-1 text-xs text-ink/40">
            For instructors without their own rate. Set a different rate for one instructor on the Instructors page.
            Pay is worked out from classes held, so a change also applies to past months.
          </p>
        </div>
        <div>
          <p className="label">Partner apps</p>
          <label className="flex items-center gap-2 text-sm text-ink/70">
            <input type="checkbox" name="classpassEnabled" defaultChecked={settings.classpassEnabled} />
            ClassPass members can register and be checked in
          </label>
          <label className="mt-1.5 flex items-center gap-2 text-sm text-ink/70">
            <input type="checkbox" name="gympassEnabled" defaultChecked={settings.gympassEnabled} />
            Gympass (Wellhub) members can register and be checked in
          </label>
          <p className="mt-1 text-xs text-ink/40">With both off, the partner registration page is hidden.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="timezone">Time zone</label>
            <select id="timezone" name="timezone" value={tz} onChange={(e) => setTz(e.target.value)} className="input">
              {timeZones.map((z) => (
                <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="currency">Currency</label>
            <select id="currency" name="currency" value={cur} onChange={(e) => setCur(e.target.value)} className="input">
              {currencies.map((c) => (
                <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="locale">Date &amp; number format</label>
            <select id="locale" name="locale" defaultValue={locale} className="input">
              {locales.map((l) => (
                <option key={l.tag} value={l.tag}>{l.example}</option>
              ))}
            </select>
          </div>
        </div>
        {tz !== timeZone ? (
          <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
            <label className="flex items-start gap-2">
              <input type="checkbox" name="keepLocalTimes" defaultChecked className="mt-0.5" />
              <span>
                Keep my {upcomingClasses} upcoming class{upcomingClasses === 1 ? "" : "es"} at the same local time (a 6 PM
                class stays at 6 PM in {tz.replace(/_/g, " ")}).
                <span className="block text-amber-800/80">
                  Untick only if the old time zone was wrong and the classes already happen at the right moment.
                </span>
              </span>
            </label>
          </div>
        ) : null}
        {cur !== currency ? (
          <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
            Prices aren&apos;t converted: a package at {currency} 59 becomes {cur} 59. Check your package prices after saving.
            {settings.cardPaymentsEnabled ? " Your Stripe account must also accept this currency." : ""}
          </p>
        ) : null}
      </section>

      {state && !state.ok ? <p className="rounded-lg bg-magenta/10 px-3 py-2 text-sm text-magenta-deep">{state.error}</p> : null}
      {state?.ok ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Saved. Every page now uses these settings.
          {state.movedClasses !== undefined
            ? ` ${state.movedClasses} upcoming class${state.movedClasses === 1 ? "" : "es"} kept at the same local time.`
            : ""}
        </p>
      ) : null}

      <SubmitButton pendingText="Saving…">Save settings</SubmitButton>
    </form>
  );
}

function ColorField({ name, label, hint, value, onChange }: { name: string; label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <div className="flex items-center gap-3">
        <input id={name} name={name} type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-ink/10 bg-white p-1" />
        <input
          value={value}
          onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && onChange(e.target.value)}
          className="input w-28 font-mono uppercase"
          aria-label={`${label} hex code`}
        />
      </div>
      <p className="mt-1 text-xs text-ink/40">{hint}</p>
    </div>
  );
}
