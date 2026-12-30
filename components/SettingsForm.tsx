"use client";

import { useState } from "react";
import { useFormState } from "react-dom";
import { saveSettingsAction, type SettingsResult } from "@/app/actions/settings";
import { SubmitButton } from "./SubmitButton";
import type { StudioSettings } from "@/db/schema";

const MAX_BYTES = 300 * 1024;

/**
 * Shrinks a large raster logo in the browser (max 800px wide, WebP, then
 * PNG if WebP isn't supported) so phone photos and big exports fit under
 * the 300 KB limit. SVGs and small files are left as they are.
 */
async function shrinkLogo(file: File): Promise<File> {
  if (file.type === "image/svg+xml" || file.size <= MAX_BYTES) return file;
  const bitmap = await createImageBitmap(file);
  for (const width of [800, 600, 400]) {
    const scale = Math.min(1, width / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const type of ["image/webp", "image/png"]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.9));
      if (blob && blob.type === type && blob.size <= MAX_BYTES) {
        return new File([blob], file.name.replace(/\.[^.]+$/, "") + (type === "image/webp" ? ".webp" : ".png"), { type });
      }
    }
  }
  return file; // still too big: the server explains the limit
}

export default function SettingsForm({ settings, hasLogo, logoVersion }: { settings: Omit<StudioSettings, "logoDataUrl" | "updatedAt">; hasLogo: boolean; logoVersion: number }) {
  const [state, action] = useFormState(saveSettingsAction, null as SettingsResult);
  const [brand, setBrand] = useState(settings.brandColor);
  const [accent, setAccent] = useState(settings.accentColor);
  const [logoNote, setLogoNote] = useState<string | null>(null);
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
      const small = await shrinkLogo(file);
      if (small !== file) {
        const dt = new DataTransfer();
        dt.items.add(small);
        input.files = dt.files;
        setLogoNote(`Resized from ${Math.round(file.size / 1024)} KB to ${Math.round(small.size / 1024)} KB.`);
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
              <img src={logoPreview} alt="New logo preview" className="h-12 w-auto rounded" />
              <span className="text-xs text-ink/50">New logo. Click “Save settings” to use it.</span>
            </div>
          ) : null}
          {logoNote ? <p className="mt-1 text-xs text-ink/60">{logoNote}</p> : null}
          <p className="mt-1 text-xs text-ink/40">PNG, JPG, WebP or SVG. Big images are resized automatically. A wide logo on a transparent background works best.</p>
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

      {state && !state.ok ? <p className="rounded-lg bg-magenta/10 px-3 py-2 text-sm text-magenta-deep">{state.error}</p> : null}
      {state?.ok ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Saved. Every page now uses these settings.</p> : null}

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
