import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pruneHomekentUploads } from "../../../scripts/homekent-prune-uploads.mjs";
import {
  estimateFor,
  parseContact,
  parseSelection,
  standardAssessment,
  type QuoteRecord,
} from "./estimate-record";
import { buildQuoteEmail, splitAttachments } from "./quote-email";
import { clientIp, createRateLimiter } from "./rate-limit";
import {
  claimQuoteSend,
  createEstimateDir,
  detectImageType,
  isValidEstimateId,
  markQuoteSent,
  newEstimateId,
  releaseQuoteSend,
  SEND_LOCK_STALE_MS,
} from "./uploads";
import { parseVisionAssessment } from "./vision";

describe("parseVisionAssessment", () => {
  const valid = {
    roomsDetected: ["kitchen", "bathroom", "kitchen"],
    conditionLevel: 2,
    suggestedAddons: ["oven", "jacuzzi"],
    summary: "  Some grease on the hob and limescale in the shower.  ",
    needsManualQuote: false,
  };

  it("accepts and normalises valid model output", () => {
    expect(parseVisionAssessment(valid)).toEqual({
      roomsDetected: ["kitchen", "bathroom"],
      conditionLevel: 2,
      suggestedAddons: ["oven"],
      summary: "Some grease on the hob and limescale in the shower.",
      needsManualQuote: false,
    });
  });

  it("forces manual review for level 4", () => {
    expect(parseVisionAssessment({ ...valid, conditionLevel: 4 })?.needsManualQuote).toBe(true);
  });

  it("rejects missing or out-of-range fields", () => {
    expect(parseVisionAssessment(null)).toBeNull();
    expect(parseVisionAssessment({ ...valid, conditionLevel: 7 })).toBeNull();
    expect(parseVisionAssessment({ ...valid, summary: "" })).toBeNull();
  });

  it("ignores any price the model tries to slip in", () => {
    const parsed = parseVisionAssessment({ ...valid, price: 999 });
    expect(parsed).not.toHaveProperty("price");
  });
});

describe("parseSelection", () => {
  it("validates service and size combinations", () => {
    expect(parseSelection({ service: "deep", size: "medium" }).ok).toBe(true);
    expect(parseSelection({ service: "airbnb", size: "medium" })).toEqual({
      ok: false,
      error: "Please choose a property size for this service.",
    });
    expect(parseSelection({ service: "carpets", size: "small" }).ok).toBe(false);
  });

  it("parses add-ons sent as a JSON string from multipart forms", () => {
    const result = parseSelection({
      service: "airbnb",
      size: "2b2ba",
      addons: JSON.stringify({ linen: true, linenBeds: 2, oven: true }),
    });
    expect(result.ok && result.selection.addons).toEqual({
      oven: true,
      linen: true,
      linenBeds: 2,
      fridge: false,
      sameDay: false,
    });
    expect(parseSelection({ service: "deep", size: "small", addons: "{bad" }).ok).toBe(false);
  });

  it("keeps a valid frequency for regular cleaning and defaults missing values to one-off", () => {
    expect(parseSelection({ service: "regular", size: "small", frequency: "weekly" })).toMatchObject({
      ok: true,
      selection: { service: "regular", frequency: "weekly" },
    });
    expect(parseSelection({ service: "regular", size: "small" })).toMatchObject({
      ok: true,
      selection: { frequency: "one_off" },
    });
    expect(parseSelection({ service: "regular", size: "small", frequency: "biweekly" })).toMatchObject({
      ok: true,
      selection: { frequency: "one_off" },
    });
  });

  it("strips frequency from non-regular services so clients cannot spoof a discount", () => {
    const deep = parseSelection({ service: "deep", size: "small", frequency: "weekly" });
    expect(deep.ok && deep.selection.frequency).toBeUndefined();
    expect(estimateFor(deep.ok ? deep.selection : (undefined as never), standardAssessment("n/a"))).toMatchObject({
      kind: "priced",
      midpoint: 200,
      frequencyDiscount: 0,
    });
  });
});

describe("parseContact", () => {
  const base = {
    name: "Jane Smith",
    email: "jane@example.co.uk",
    phone: "07700 900123",
    postcode: "CT17 9AA",
    preferredDate: "2026-12-30",
    notes: "Dog in the garden",
  };

  it("accepts a complete request", () => {
    expect(parseContact(base, "2026-12-22").ok).toBe(true);
  });

  it("explains what is wrong in British English", () => {
    expect(parseContact({ ...base, postcode: "" }, "2026-12-22")).toEqual({
      ok: false,
      error: "Please fill in all required fields.",
    });
    expect(parseContact({ ...base, email: "nope" }, "2026-12-22")).toMatchObject({
      error: "Please enter a valid email address.",
    });
    expect(parseContact({ ...base, phone: "123" }, "2026-12-22")).toMatchObject({
      error: "Please enter a valid UK phone number.",
    });
    expect(parseContact({ ...base, preferredDate: "2026-12-01" }, "2026-12-22")).toMatchObject({
      error: "Your preferred date can't be in the past.",
    });
  });
});

describe("quote email", () => {
  function record(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
    const selection = {
      service: "deep" as const,
      size: "medium" as const,
      addons: { oven: true, linen: false, linenBeds: 0, fridge: false, sameDay: false },
    };
    const assessment = { ...standardAssessment("Light dust throughout."), conditionLevel: 2 as const, roomsDetected: ["kitchen"] };
    return {
      id: "hk-20261222-abcdef123456",
      submittedAt: "2026-12-22T10:00:00.000Z",
      contact: {
        name: "Jane Smith",
        email: "jane@example.co.uk",
        phone: "07700 900123",
        postcode: "CT14",
        preferredDate: "2026-12-30",
        notes: "",
      },
      selection,
      estimate: estimateFor(selection, assessment),
      source: "ai",
      assessment,
      photos: ["photo-01.jpg"],
      email: { sent: false, attached: [], notAttached: [] },
      ...overrides,
    };
  }

  it("includes the customer, breakdown and AI notes", () => {
    const { subject, text } = buildQuoteEmail(record(), { notAttached: [], uploadDir: "/srv/x" });
    expect(subject).toBe("HomeKent photo quote — Deep cleaning, 3 bed / 1–2 bath — £325–£400");
    expect(text).toContain("Preferred date: Wednesday 30 December 2026");
    expect(text).toContain("Oven detail: £45");
    expect(text).toContain("Moderate condition (×1.2): £53");
    expect(text).toContain("Range shown to customer: £325 – £400");
    expect(text).toContain("Summary: Light dust throughout.");
  });

  it("flags manual quotes without showing a range", () => {
    const selection = record().selection;
    const assessment = { ...standardAssessment("Builders' dust everywhere."), conditionLevel: 4 as const, needsManualQuote: true };
    const { subject, text } = buildQuoteEmail(
      record({ assessment, estimate: estimateFor(selection, assessment) }),
      { notAttached: [], uploadDir: "/srv/x" },
    );
    expect(subject).toContain("manual quote needed");
    expect(text).toContain("MANUAL QUOTE NEEDED");
    expect(text).not.toContain("Range shown to customer");
  });

  it("marks no-photo requests as standard-condition guide estimates", () => {
    const selection = record().selection;
    const assessment = standardAssessment("No photos were provided.");
    const { subject, text } = buildQuoteEmail(
      record({ source: "no-photos", photos: [], assessment, estimate: estimateFor(selection, assessment) }),
      { notAttached: [], uploadDir: "/srv/x" },
    );
    expect(subject).toBe("HomeKent instant quote (no photos) — Deep cleaning, 3 bed / 1–2 bath — £280–£340");
    expect(text).toContain("NO PHOTOS ATTACHED");
    expect(text).toContain("standard-condition guide estimate (Level 1, ×1.0)");
    expect(text).toContain("Deep cleaning — 3 bed / 1–2 bath: £265");
    expect(text).toContain("Oven detail: £45");
    expect(text).toContain("Condition: Standard (Level 1, ×1.0)");
    expect(text).toContain("Range shown to customer: £280 – £340");
    expect(text).toContain("No photos submitted.");
    expect(text).not.toContain("based on their photos");
  });

  it("shows regular cleaning frequency in the office email", () => {
    const selection = {
      service: "regular" as const,
      size: "small" as const,
      addons: { oven: false, linen: false, linenBeds: 0, fridge: false, sameDay: false },
      frequency: "weekly" as const,
    };
    const assessment = standardAssessment("No photos were provided.");
    const { text } = buildQuoteEmail(
      record({
        selection,
        source: "no-photos",
        photos: [],
        assessment,
        estimate: estimateFor(selection, assessment),
      }),
      { notAttached: [], uploadDir: "/srv/x" },
    );
    expect(text).toContain("Frequency: Weekly (−15% off regular clean)");
    expect(text).toContain("Weekly discount (−15%): −£9.90");
    expect(text).toContain("Midpoint: £56.10");

    const fortnightly = { ...selection, frequency: "fortnightly" as const };
    expect(
      buildQuoteEmail(
        record({ selection: fortnightly, estimate: estimateFor(fortnightly, assessment) }),
        { notAttached: [], uploadDir: "/srv/x" },
      ).text,
    ).toContain("Frequency: Fortnightly (−10% off regular clean)");

    const oneOff = { ...selection, frequency: "one_off" as const };
    expect(
      buildQuoteEmail(record({ selection: oneOff, estimate: estimateFor(oneOff, assessment) }), {
        notAttached: [],
        uploadDir: "/srv/x",
      }).text,
    ).toContain("Frequency: One-off");
  });

  it("does not mention frequency for non-regular services", () => {
    const { text } = buildQuoteEmail(record(), { notAttached: [], uploadDir: "/srv/x" });
    expect(text).not.toContain("Frequency:");
  });

  it("keeps the photo wording for photo requests", () => {
    const { text } = buildQuoteEmail(record(), { notAttached: [], uploadDir: "/srv/x" });
    expect(text).not.toContain("NO PHOTOS ATTACHED");
    expect(text).toContain("based on their photos");
  });

  it("splits attachments by cumulative size", () => {
    const photo = (filename: string, size: number) => ({ filename, size, path: `/x/${filename}`, mimeType: "image/jpeg" });
    const result = splitAttachments([photo("a", 400), photo("b", 400), photo("c", 100)], 900);
    expect(result.attached.map((p) => p.filename)).toEqual(["a", "b", "c"]);
    const tight = splitAttachments([photo("a", 400), photo("b", 400), photo("c", 100)], 500);
    expect(tight.attached.map((p) => p.filename)).toEqual(["a", "c"]);
    expect(tight.notAttached.map((p) => p.filename)).toEqual(["b"]);
  });
});

describe("rate limiter", () => {
  it("blocks after the limit and resets after the window", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000 });
    expect(limiter.check("1.2.3.4", 0).allowed).toBe(true);
    expect(limiter.check("1.2.3.4", 10).allowed).toBe(true);
    expect(limiter.check("1.2.3.4", 20)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.check("5.6.7.8", 20).allowed).toBe(true);
    expect(limiter.check("1.2.3.4", 1001).allowed).toBe(true);
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>) => new Request("http://x", { headers });

  it("uses the proxy-appended (rightmost) forwarded address", () => {
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(req({ "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(req({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(req({}))).toBe("unknown");
  });
});

describe("quote send lock", () => {
  const previousDir = process.env.HOMEKENT_UPLOAD_DIR;
  let dir = "";
  afterEach(async () => {
    process.env.HOMEKENT_UPLOAD_DIR = previousDir;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("lets exactly one concurrent submission send", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "hk-lock-"));
    process.env.HOMEKENT_UPLOAD_DIR = dir;
    const id = newEstimateId();
    await createEstimateDir(id);

    const results = await Promise.all(Array.from({ length: 5 }, () => claimQuoteSend(id)));
    expect(results.filter((r) => r === "claimed")).toHaveLength(1);
    expect(results.filter((r) => r === "busy")).toHaveLength(4);

    await markQuoteSent(id);
    expect(await claimQuoteSend(id, Date.now() + SEND_LOCK_STALE_MS * 10)).toBe("sent");
  });

  it("allows a retry after a failed send or a stale pending lock", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "hk-lock-"));
    process.env.HOMEKENT_UPLOAD_DIR = dir;
    const id = newEstimateId();
    await createEstimateDir(id);

    expect(await claimQuoteSend(id)).toBe("claimed");
    await releaseQuoteSend(id);
    expect(await claimQuoteSend(id)).toBe("claimed");
    expect(await claimQuoteSend(id)).toBe("busy");
    expect(await claimQuoteSend(id, Date.now() + SEND_LOCK_STALE_MS + 1000)).toBe("claimed");
  });
});

describe("uploads", () => {
  it("generates safe estimate IDs and rejects traversal attempts", () => {
    const id = newEstimateId(new Date("2026-12-22T12:00:00Z"));
    expect(id).toMatch(/^hk-20261222-[a-f0-9]{12}$/);
    expect(isValidEstimateId(id)).toBe(true);
    expect(isValidEstimateId("../../etc")).toBe(false);
    expect(isValidEstimateId("hk-20261222-abcdef123456/..")).toBe(false);
  });

  it("detects image types from magic bytes", () => {
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext).toBe("png");
    expect(detectImageType(Buffer.from("RIFF0000WEBPVP8 ", "ascii"))?.ext).toBe("webp");
    expect(detectImageType(Buffer.from("<svg></svg>"))).toBeNull();
  });
});

describe("pruneHomekentUploads", () => {
  let root = "";
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function folder(name: string, files: Record<string, number>) {
    const dir = path.join(root, name);
    await mkdir(dir, { recursive: true });
    for (const [file, ageDays] of Object.entries(files)) {
      const filePath = path.join(dir, file);
      await writeFile(filePath, "{}");
      const time = new Date(Date.now() - ageDays * 86_400_000);
      await utimes(filePath, time, time);
    }
  }

  it("removes abandoned estimates and old quotes only", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "hk-prune-"));
    await folder("hk-20260101-aaaaaaaaaaaa", { "estimate.json": 30 });
    await folder("hk-20261220-bbbbbbbbbbbb", { "estimate.json": 2 });
    await folder("hk-20260601-cccccccccccc", { "estimate.json": 60, "quote.json": 60 });
    await folder("hk-20250101-dddddddddddd", { "estimate.json": 200, "quote.json": 200 });
    await folder("not-an-estimate", { "estimate.json": 999 });

    const dry = await pruneHomekentUploads({ root, dryRun: true });
    expect(dry.removed.sort()).toEqual(["hk-20250101-dddddddddddd", "hk-20260101-aaaaaaaaaaaa"]);

    const result = await pruneHomekentUploads({ root });
    expect(result.removed.sort()).toEqual(["hk-20250101-dddddddddddd", "hk-20260101-aaaaaaaaaaaa"]);
    expect(result.kept).toBe(2);
    const again = await pruneHomekentUploads({ root });
    expect(again.removed).toEqual([]);
  });

  it("copes with a missing upload directory", async () => {
    expect(await pruneHomekentUploads({ root: "/nonexistent/hk" })).toEqual({ removed: [], kept: 0 });
  });
});
