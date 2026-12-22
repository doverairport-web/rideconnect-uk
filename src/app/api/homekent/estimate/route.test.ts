import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EstimateRecord } from "@/lib/homekent/estimate-record";

vi.mock("@/lib/homekent/vision", async () => {
  const actual = await vi.importActual<typeof import("@/lib/homekent/vision")>("@/lib/homekent/vision");
  return {
    ...actual,
    visionEnabled: () => false,
  };
});

const { POST } = await import("./route");

let ipCounter = 0;
function post(fields: Record<string, string>, ip = `203.0.113.${++ipCounter}`) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return POST(
    new Request("http://homekent.test/api/homekent/estimate", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body,
    }),
  );
}

describe("POST /api/homekent/estimate — frequency recalculation", () => {
  const previousDir = process.env.HOMEKENT_UPLOAD_DIR;
  let dir = "";

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "hk-estimate-"));
    process.env.HOMEKENT_UPLOAD_DIR = dir;
  });
  afterAll(async () => {
    process.env.HOMEKENT_UPLOAD_DIR = previousDir;
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("recalculates a weekly regular-clean discount and ignores client prices", async () => {
    const response = await post({
      service: "regular",
      size: "small",
      frequency: "weekly",
      addons: JSON.stringify({ oven: false }),
      midpoint: "1",
      min: "1",
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.estimate).toMatchObject({
      kind: "priced",
      frequency: "weekly",
      frequencyDiscount: 9.9,
      midpoint: 56.1,
      min: 50,
      max: 60,
    });

    const stored = JSON.parse(await readFile(path.join(dir, payload.estimateId, "estimate.json"), "utf8")) as EstimateRecord;
    expect(stored.selection.frequency).toBe("weekly");
  });

  it("does not apply a regular-clean discount to deep cleaning", async () => {
    const response = await post({
      service: "deep",
      size: "small",
      frequency: "weekly",
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.estimate).toMatchObject({
      kind: "priced",
      midpoint: 200,
      frequencyDiscount: 0,
    });
    expect(payload.estimate.frequency).toBeUndefined();

    const stored = JSON.parse(await readFile(path.join(dir, payload.estimateId, "estimate.json"), "utf8")) as EstimateRecord;
    expect(stored.selection.frequency).toBeUndefined();
  });
});
