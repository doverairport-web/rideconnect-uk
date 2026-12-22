import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const MAX_PHOTOS = 8;
export const MIN_RECOMMENDED_PHOTOS = 2;
/** Per photo, after client-side compression (typically 150–500 KB). */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
/** Next.js middleware buffers request bodies up to 10 MB; stay under it. */
export const MAX_TOTAL_UPLOAD_BYTES = 9 * 1024 * 1024;

export type ImageType = { mimeType: string; ext: "jpg" | "png" | "webp" };

const ESTIMATE_ID_PATTERN = /^hk-\d{8}-[a-f0-9]{12}$/;
const PHOTO_FILE_PATTERN = /^photo-\d{2}\.(jpg|png|webp)$/;

export function uploadRoot(): string {
  const configured = process.env.HOMEKENT_UPLOAD_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), "data", "homekent-uploads"));
}

export function newEstimateId(now = new Date()): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, "");
  return `hk-${day}-${randomBytes(6).toString("hex")}`;
}

export function isValidEstimateId(id: unknown): id is string {
  return typeof id === "string" && ESTIMATE_ID_PATTERN.test(id);
}

export function estimateDir(id: string): string {
  if (!isValidEstimateId(id)) throw new Error("Invalid estimate reference.");
  return path.join(uploadRoot(), id);
}

/** Sniffs magic bytes rather than trusting the browser-supplied MIME type. */
export function detectImageType(buffer: Buffer): ImageType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { mimeType: "image/png", ext: "png" };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: "webp" };
  }
  return null;
}

export async function createEstimateDir(id: string): Promise<string> {
  const dir = estimateDir(id);
  await mkdir(dir, { recursive: true, mode: 0o750 });
  return dir;
}

export async function savePhoto(id: string, index: number, data: Buffer, type: ImageType): Promise<string> {
  const filename = `photo-${String(index + 1).padStart(2, "0")}.${type.ext}`;
  await writeFile(path.join(estimateDir(id), filename), data, { mode: 0o640 });
  return filename;
}

export async function writeEstimateJson(id: string, name: "estimate.json" | "quote.json", data: unknown) {
  await writeFile(path.join(estimateDir(id), name), `${JSON.stringify(data, null, 2)}\n`, { mode: 0o640 });
}

export async function readEstimateJson<T>(id: string, name: "estimate.json" | "quote.json"): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path.join(estimateDir(id), name), "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const SEND_LOCK = "quote.lock";
export const SEND_LOCK_STALE_MS = 5 * 60 * 1000;

/**
 * Exclusive claim on sending the office email for an estimate, so concurrent
 * or repeated submissions never email twice. The lock file holds "pending"
 * while sending and "sent" afterwards; a pending lock older than
 * SEND_LOCK_STALE_MS (crashed process) can be reclaimed.
 */
export async function claimQuoteSend(id: string, now = Date.now()): Promise<"claimed" | "sent" | "busy"> {
  const lockPath = path.join(estimateDir(id), SEND_LOCK);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await writeFile(lockPath, "pending", { flag: "wx", mode: 0o640 });
      return "claimed";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const state = (await readFile(lockPath, "utf8").catch(() => "")).trim();
    if (state === "sent") return "sent";
    const info = await stat(lockPath).catch(() => null);
    if (!info || now - info.mtimeMs <= SEND_LOCK_STALE_MS) return "busy";
    await rm(lockPath, { force: true });
  }
  return "busy";
}

export async function markQuoteSent(id: string) {
  await writeFile(path.join(estimateDir(id), SEND_LOCK), "sent", { mode: 0o640 });
}

export async function releaseQuoteSend(id: string) {
  await rm(path.join(estimateDir(id), SEND_LOCK), { force: true });
}

export type StoredPhoto = { filename: string; path: string; size: number; mimeType: string };

export async function listPhotos(id: string): Promise<StoredPhoto[]> {
  const dir = estimateDir(id);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const photos: StoredPhoto[] = [];
  for (const filename of names.filter((name) => PHOTO_FILE_PATTERN.test(name)).sort()) {
    const filePath = path.join(dir, filename);
    const data = await readFile(filePath);
    const type = detectImageType(data);
    if (!type) continue;
    photos.push({ filename, path: filePath, size: data.length, mimeType: type.mimeType });
  }
  return photos;
}
