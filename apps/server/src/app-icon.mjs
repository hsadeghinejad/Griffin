// The install's logo as PNG for the home screen: an iPhone takes no SVG icon (apple-touch-icon is a
// PNG), and Android wants 192/512 PNGs in the manifest to offer «install». Drawn from whatever
// icon.svg this install serves (its own brand, or Griffin's), so a rebrand changes them too.
import crypto from "node:crypto";

export const ICON_SIZES = [180, 192, 512];

let Resvg = null;
const cache = new Map(); // `${size}:${hash}` → PNG bytes; a few entries at most

/** The SVG drawn at size×size pixels, as PNG bytes; null for a size not offered. */
export async function iconPng(svg, size) {
  if (!ICON_SIZES.includes(size) || !svg) return null;
  const key = `${size}:${crypto.createHash("sha1").update(svg).digest("hex")}`;
  if (cache.has(key)) return cache.get(key);
  Resvg ||= (await import("@resvg/resvg-js")).Resvg;
  const png = new Resvg(String(svg), { fitTo: { mode: "width", value: size }, font: { loadSystemFonts: false } }).render().asPng();
  if (cache.size > 12) cache.clear();
  cache.set(key, png);
  return png;
}

/** The manifest's icons: the SVG for any size, the PNGs a phone needs to install the app. */
export function manifestIcons() {
  return [
    { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" },
    ...ICON_SIZES.filter((size) => size !== 180).map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
  ];
}
