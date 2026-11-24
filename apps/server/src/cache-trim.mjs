// Keeps rebuildable build caches (Go's GOCACHE) under a size cap. Go only drops entries unused for
// five days, so a few busy days of agent builds grew ~/.cache/go-build to 5.5 GB on one install and
// filled the host disk (2026-11-24). Oldest files go first; anything touched recently stays, so a
// build that is running right now keeps what it is using. A deleted entry is only a cache miss.
import fs from "node:fs/promises";
import path from "node:path";

// Go's own bookkeeping files at the cache root; never entries.
const KEEP_NAMES = new Set(["README", "trim.txt"]);

async function listFiles(dir) {
  const files = [];
  const walk = async (current) => {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !(current === dir && KEEP_NAMES.has(entry.name))) {
        try {
          const st = await fs.stat(full);
          files.push({ path: full, size: st.size, mtimeMs: st.mtimeMs });
        } catch {}
      }
    }
  };
  await walk(dir);
  return files;
}

// Trims `dir` down to `maxBytes`, oldest-modified first, never touching files newer than
// `keepRecentMs`. Returns { before, after, removed } in bytes / file count.
export async function trimCacheDir({ dir, maxBytes, keepRecentMs = 2 * 60 * 60_000, now = Date.now() }) {
  const files = await listFiles(dir);
  const before = files.reduce((sum, f) => sum + f.size, 0);
  let after = before;
  let removed = 0;
  if (before <= maxBytes) return { before, after, removed };
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const file of files) {
    if (after <= maxBytes) break;
    if (now - file.mtimeMs < keepRecentMs) break;
    try {
      await fs.unlink(file.path);
      after -= file.size;
      removed += 1;
    } catch {}
  }
  return { before, after, removed };
}

// The Go build caches this process can see: GOCACHE when set, and the default under HOME.
export function goCacheDirs({ env = process.env, home }) {
  const dirs = new Set();
  if (env.GOCACHE && env.GOCACHE !== "off") dirs.add(path.resolve(env.GOCACHE));
  if (home) dirs.add(path.join(home, ".cache", "go-build"));
  return [...dirs];
}
