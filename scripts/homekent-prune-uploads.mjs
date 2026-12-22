#!/usr/bin/env node
/**
 * Prune old HomeKent photo-quote uploads so disk usage stays bounded.
 *
 *   node scripts/homekent-prune-uploads.mjs [--dry-run] [--abandoned-days=14] [--quoted-days=90]
 *
 * - Estimates the customer never sent (no quote.json) are removed after --abandoned-days.
 * - Sent quote requests (photos + quote.json) are removed after --quoted-days.
 * Reads HOMEKENT_UPLOAD_DIR (default ./data/homekent-uploads). Only folders
 * matching the estimate ID format are ever touched.
 */
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ESTIMATE_ID_PATTERN = /^hk-\d{8}-[a-f0-9]{12}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

async function mtimeMs(filePath) {
  try {
    return (await stat(filePath)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * @param {{ root: string, now?: number, abandonedDays?: number, quotedDays?: number, dryRun?: boolean }} options
 * @returns {Promise<{ removed: string[], kept: number }>}
 */
export async function pruneHomekentUploads({
  root,
  now = Date.now(),
  abandonedDays = 14,
  quotedDays = 90,
  dryRun = false,
}) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return { removed: [], kept: 0 };
    throw error;
  }

  const removed = [];
  let kept = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !ESTIMATE_ID_PATTERN.test(entry.name)) continue;
    const dir = path.join(root, entry.name);
    const quoted = await mtimeMs(path.join(dir, "quote.json"));
    const reference =
      quoted ?? (await mtimeMs(path.join(dir, "estimate.json"))) ?? (await mtimeMs(dir));
    const maxAgeMs = (quoted !== null ? quotedDays : abandonedDays) * DAY_MS;

    if (reference !== null && now - reference > maxAgeMs) {
      if (!dryRun) await rm(dir, { recursive: true, force: true });
      removed.push(entry.name);
    } else {
      kept += 1;
    }
  }
  return { removed, kept };
}

function parseArgs(argv) {
  const options = { dryRun: false, abandonedDays: 14, quotedDays: 90 };
  for (const arg of argv) {
    if (arg === "--dry-run") options.dryRun = true;
    const match = arg.match(/^--(abandoned-days|quoted-days)=(\d+)$/);
    if (match) {
      const value = Number(match[2]);
      if (match[1] === "abandoned-days") options.abandonedDays = value;
      else options.quotedDays = value;
    }
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(
    process.env.HOMEKENT_UPLOAD_DIR?.trim() || path.join(process.cwd(), "data", "homekent-uploads"),
  );
  const options = parseArgs(process.argv.slice(2));
  pruneHomekentUploads({ root, ...options })
    .then(({ removed, kept }) => {
      const verb = options.dryRun ? "Would remove" : "Removed";
      console.log(`${verb} ${removed.length} upload folder(s) from ${root}; kept ${kept}.`);
      for (const name of removed) console.log(`  ${name}`);
    })
    .catch((error) => {
      console.error("HomeKent upload prune failed:", error);
      process.exitCode = 1;
    });
}
