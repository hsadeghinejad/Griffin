import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { goCacheDirs, trimCacheDir } from "../src/cache-trim.mjs";

const HOUR = 60 * 60_000;

function cacheWith(files, now) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-cache-"));
  for (const [name, size, ageMs] of files) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.alloc(size));
    const t = new Date(now - ageMs);
    fs.utimesSync(full, t, t);
  }
  return dir;
}

test("under the cap nothing is removed", async () => {
  const now = Date.now();
  const dir = cacheWith([["aa/1-d", 100, 10 * HOUR]], now);
  const r = await trimCacheDir({ dir, maxBytes: 1000, now });
  assert.deepEqual(r, { before: 100, after: 100, removed: 0 });
  assert.ok(fs.existsSync(path.join(dir, "aa/1-d")));
});

test("over the cap the oldest go first, until under it", async () => {
  const now = Date.now();
  const dir = cacheWith([
    ["aa/old-d", 400, 50 * HOUR],
    ["bb/mid-d", 400, 20 * HOUR],
    ["cc/new-d", 400, 5 * HOUR],
  ], now);
  const r = await trimCacheDir({ dir, maxBytes: 800, now });
  assert.equal(r.removed, 1);
  assert.equal(r.after, 800);
  assert.ok(!fs.existsSync(path.join(dir, "aa/old-d")));
  assert.ok(fs.existsSync(path.join(dir, "bb/mid-d")));
  assert.ok(fs.existsSync(path.join(dir, "cc/new-d")));
});

test("recently touched files stay even over the cap (a running build keeps its entries)", async () => {
  const now = Date.now();
  const dir = cacheWith([
    ["aa/old-d", 400, 10 * HOUR],
    ["bb/now-d", 400, 10 * 60_000],
    ["cc/now2-d", 400, 60_000],
  ], now);
  const r = await trimCacheDir({ dir, maxBytes: 100, keepRecentMs: 2 * HOUR, now });
  assert.equal(r.removed, 1);
  assert.ok(fs.existsSync(path.join(dir, "bb/now-d")));
  assert.ok(fs.existsSync(path.join(dir, "cc/now2-d")));
});

test("Go's README and trim.txt at the root are kept", async () => {
  const now = Date.now();
  const dir = cacheWith([["README", 500, 100 * HOUR], ["trim.txt", 500, 100 * HOUR], ["aa/x-d", 500, 100 * HOUR]], now);
  const r = await trimCacheDir({ dir, maxBytes: 0, now });
  assert.equal(r.removed, 1);
  assert.ok(fs.existsSync(path.join(dir, "README")));
  assert.ok(fs.existsSync(path.join(dir, "trim.txt")));
});

test("a missing cache folder is not an error", async () => {
  const r = await trimCacheDir({ dir: path.join(os.tmpdir(), "griffin-no-such-cache-xyz"), maxBytes: 0 });
  assert.deepEqual(r, { before: 0, after: 0, removed: 0 });
});

test("goCacheDirs: GOCACHE and the HOME default, no duplicates, off ignored", () => {
  assert.deepEqual(goCacheDirs({ env: {}, home: "/h" }), ["/h/.cache/go-build"]);
  assert.deepEqual(goCacheDirs({ env: { GOCACHE: "/c" }, home: "/h" }), ["/c", "/h/.cache/go-build"]);
  assert.deepEqual(goCacheDirs({ env: { GOCACHE: "/h/.cache/go-build" }, home: "/h" }), ["/h/.cache/go-build"]);
  assert.deepEqual(goCacheDirs({ env: { GOCACHE: "off" }, home: "/h" }), ["/h/.cache/go-build"]);
});
