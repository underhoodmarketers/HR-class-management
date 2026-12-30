import { getSettings } from "@/lib/settings";

/**
 * The school's logo, or its name when no logo is uploaded. The default
 * two-tone name ("Holistic <Rhythm>") colours the last word in the brand
 * colour.
 */
export default async function BrandMark({
  className = "",
  size = "md",
  highlightClass = "text-magenta",
}: {
  className?: string;
  size?: "sm" | "md" | "lg";
  highlightClass?: string;
}) {
  const s = await getSettings();
  // Default heights in px, scaled by the school's "Logo size" setting.
  const base = size === "sm" ? 48 : size === "lg" ? 96 : 80;
  const height = Math.round((base * (s.logoScale ?? 100)) / 100);
  if (s.logoDataUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`/brand/logo?v=${s.updatedAt.getTime()}`} alt={s.name} style={{ height }}
        className={`w-auto max-w-full object-contain ${size === "lg" ? "mx-auto block" : ""} ${className}`} />;
  }
  const words = s.name.trim().split(/\s+/);
  const last = words.length > 1 ? words.pop() : null;
  return (
    <span className={`font-display font-600 ${className}`}>
      {words.join(" ")}
      {last ? <> <span className={highlightClass}>{last}</span></> : null}
    </span>
  );
}
