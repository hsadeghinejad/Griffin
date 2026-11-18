import test from "node:test";
import assert from "node:assert/strict";
import { ICON_SIZES, iconPng, manifestIcons } from "../src/app-icon.mjs";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#17100b"/></svg>';

test("the logo is drawn as a PNG of each offered size, an iPhone's 180 among them", async () => {
  assert.ok(ICON_SIZES.includes(180));
  for (const size of ICON_SIZES) {
    const png = await iconPng(svg, size);
    assert.deepEqual([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join(""), "PNG");
    assert.equal(png.readUInt32BE(16), size, "width");
    assert.equal(png.readUInt32BE(20), size, "height");
  }
  assert.equal(await iconPng(svg, 64), null, "no size that is not offered");
  assert.equal(await iconPng("", 180), null);
  assert.equal(await iconPng(svg, 180), await iconPng(svg, 180), "drawn once per logo");
});

test("the manifest offers the SVG and the 192/512 PNGs Android needs to install", () => {
  const icons = manifestIcons();
  assert.equal(icons[0].src, "/icon.svg");
  assert.deepEqual(icons.filter((i) => i.type === "image/png").map((i) => i.sizes), ["192x192", "512x512"]);
});
