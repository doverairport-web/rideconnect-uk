import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EstimateRecord, QuoteRecord } from "@/lib/homekent/estimate-record";
import { standardAssessment } from "@/lib/homekent/estimate-record";
import { createEstimateDir, newEstimateId, writeEstimateJson } from "@/lib/homekent/uploads";

const sendHomekentEmail = vi.fn();
vi.mock("@/lib/homekent/email", () => ({
  homekentSmtpConfigured: () => true,
  sendHomekentEmail: (options: unknown) => sendHomekentEmail(options),
}));

const { POST } = await import("./route");

const contact = {
  name: "Jane Smith",
  email: "jane@example.co.uk",
  phone: "07700 900123",
  postcode: "CT17 9AA",
  preferredDate: "2099-01-15",
  notes: "Parking on the drive",
};

let ipCounter = 0;
function post(body: unknown, ip = `203.0.113.${++ipCounter}`) {
  return POST(
    new Request("http://homekent.test/api/homekent/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
}

function noPhotoBody(overrides: Record<string, unknown> = {}) {
  return {
    mode: "no-photos",
    requestId: newEstimateId(),
    service: "deep",
    size: "medium",
    addons: { oven: true },
    ...contact,
    ...overrides,
  };
}

describe("POST /api/homekent/quote — no-photo instant estimate", () => {
  const previousDir = process.env.HOMEKENT_UPLOAD_DIR;
  let dir = "";

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "hk-route-"));
    process.env.HOMEKENT_UPLOAD_DIR = dir;
  });
  afterAll(async () => {
    process.env.HOMEKENT_UPLOAD_DIR = previousDir;
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    sendHomekentEmail.mockReset();
    sendHomekentEmail.mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("recalculates the standard Level 1 price on the server and ignores client totals", async () => {
    const body = noPhotoBody({
      conditionLevel: 3,
      estimate: { min: 1, max: 2, midpoint: 1 },
      min: 1,
      max: 2,
      total: 1,
    });
    const response = await post(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, reference: body.requestId });

    expect(sendHomekentEmail).toHaveBeenCalledTimes(1);
    const email = sendHomekentEmail.mock.calls[0][0];
    expect(email.to).toBe("info@homekent.co.uk");
    expect(email.replyTo).toBe(contact.email);
    expect(email.attachments).toEqual([]);
    expect(email.subject).toBe("HomeKent instant quote (no photos) — Deep cleaning, 3 bed / 1–2 bath — £280–£340");
    expect(email.text).toContain("NO PHOTOS ATTACHED");
    expect(email.text).toContain("Deep cleaning — 3 bed / 1–2 bath: £265");
    expect(email.text).toContain("Oven detail: £45");
    expect(email.text).toContain("Midpoint: £310");
    expect(email.text).not.toContain("£1 –");

    const quote = JSON.parse(await readFile(path.join(dir, body.requestId, "quote.json"), "utf8")) as QuoteRecord;
    expect(quote.source).toBe("no-photos");
    expect(quote.photos).toEqual([]);
    expect(quote.estimate).toMatchObject({ kind: "priced", conditionLevel: 1, multiplier: 1, min: 280, max: 340 });
    expect(quote.email.sent).toBe(true);
  });

  it("recalculates a weekly regular-clean discount on the server and ignores client totals", async () => {
    const body = noPhotoBody({
      service: "regular",
      size: "small",
      addons: { oven: true },
      frequency: "weekly",
      estimate: { min: 1, max: 2, midpoint: 1 },
      midpoint: 1,
    });
    const response = await post(body);
    expect(response.status).toBe(200);

    const email = sendHomekentEmail.mock.calls[0][0];
    expect(email.subject).toBe("HomeKent instant quote (no photos) — Regular cleaning, 1–2 bed / 1 bath — £90–£110");
    expect(email.text).toContain("Frequency: Weekly (−15% off regular clean)");
    expect(email.text).toContain("Regular cleaning — 1–2 bed / 1 bath: £66");
    expect(email.text).toContain("Weekly discount (−15%): −£9.90");
    expect(email.text).toContain("Oven detail: £45");
    expect(email.text).toContain("Midpoint: £101.10");
    expect(email.text).not.toContain("£1 –");

    const quote = JSON.parse(await readFile(path.join(dir, body.requestId, "quote.json"), "utf8")) as QuoteRecord;
    expect(quote.selection.frequency).toBe("weekly");
    expect(quote.estimate).toMatchObject({
      kind: "priced",
      frequency: "weekly",
      frequencyDiscount: 9.9,
      midpoint: 101.1,
      min: 90,
      max: 110,
    });
  });

  it("does not apply a regular-clean frequency discount to other services", async () => {
    const body = noPhotoBody({
      service: "deep",
      size: "small",
      addons: {},
      frequency: "weekly",
    });
    const response = await post(body);
    expect(response.status).toBe(200);

    const email = sendHomekentEmail.mock.calls[0][0];
    expect(email.subject).toBe("HomeKent instant quote (no photos) — Deep cleaning, 1–2 bed / 1 bath — £180–£220");
    expect(email.text).not.toContain("Frequency:");
    expect(email.text).not.toContain("Weekly discount");
    expect(email.text).toContain("Midpoint: £200");

    const quote = JSON.parse(await readFile(path.join(dir, body.requestId, "quote.json"), "utf8")) as QuoteRecord;
    expect(quote.selection.frequency).toBeUndefined();
    expect(quote.estimate).toMatchObject({ kind: "priced", midpoint: 200, frequencyDiscount: 0 });
  });

  it("sends the office email only once when the same request is retried", async () => {
    const body = noPhotoBody();
    expect((await post(body)).status).toBe(200);
    const retry = await post(body);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({
      ok: true,
      message: "We've already received this request — we'll be in touch shortly.",
    });
    expect(sendHomekentEmail).toHaveBeenCalledTimes(1);
  });

  it("releases the lock after a failed send so the customer can retry", async () => {
    const body = noPhotoBody();
    sendHomekentEmail.mockRejectedValueOnce(new Error("SMTP 535 authentication failed"));
    const failed = await post(body);
    expect(failed.status).toBe(500);
    const payload = await failed.json();
    expect(payload.error).toBe("Could not send your message right now. Please email info@homekent.co.uk or call us instead.");
    expect(payload.error).not.toContain("SMTP");

    expect((await post(body)).status).toBe(200);
    expect(sendHomekentEmail).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid requests without sending anything", async () => {
    const cases: Array<[Record<string, unknown>, number, string]> = [
      [{ requestId: "../../etc/passwd" }, 400, "Something went wrong preparing your request. Please refresh the page and try again."],
      [{ service: "airbnb", size: "medium" }, 400, "Please choose a property size for this service."],
      [{ service: "carpets" }, 400, "Please choose a cleaning service."],
      [{ phone: "" }, 400, "Please fill in all required fields."],
      [{ preferredDate: "2001-01-01" }, 400, "Your preferred date can't be in the past."],
    ];
    for (const [overrides, status, error] of cases) {
      const response = await post(noPhotoBody(overrides));
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ ok: false, error });
    }
    expect(sendHomekentEmail).not.toHaveBeenCalled();
  });

  it("refuses to reuse a photo estimate's reference for a no-photo request", async () => {
    const id = newEstimateId();
    await createEstimateDir(id);
    const record: EstimateRecord = {
      id,
      createdAt: new Date().toISOString(),
      selection: { service: "deep", size: "medium", addons: { oven: false, linen: false, linenBeds: 0, fridge: false, sameDay: false } },
      source: "ai",
      assessment: { ...standardAssessment("Heavy grease"), conditionLevel: 3 },
      photos: ["photo-01.jpg"],
    };
    await writeEstimateJson(id, "estimate.json", record);

    const response = await post(noPhotoBody({ requestId: id }));
    expect(response.status).toBe(409);
    expect(sendHomekentEmail).not.toHaveBeenCalled();
  });

  it("keeps the per-IP rate limit", async () => {
    const ip = "198.51.100.77";
    const statuses: number[] = [];
    for (let i = 0; i < 9; i += 1) {
      statuses.push((await post(noPhotoBody({ phone: "" }), ip)).status);
    }
    expect(statuses.slice(0, 8).every((status) => status === 400)).toBe(true);
    expect(statuses[8]).toBe(429);
  });
});
