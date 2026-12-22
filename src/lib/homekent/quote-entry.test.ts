import { describe, expect, it } from "vitest";
import { parseQuoteSearchParams, quoteEntryHref } from "./quote-entry";

describe("parseQuoteSearchParams", () => {
  it("prefills service and size and opens the no-photo estimate", () => {
    expect(parseQuoteSearchParams({ service: "deep", size: "medium", mode: "no-photos" })).toEqual({
      service: "deep",
      size: "medium",
      mode: "no-photos",
    });
  });

  it("opens the photo step with step=photos", () => {
    expect(parseQuoteSearchParams({ service: "airbnb", size: "2b2ba", step: "photos" })).toEqual({
      service: "airbnb",
      size: "2b2ba",
      mode: "photos",
    });
  });

  it("prefers the no-photo estimate when both are given", () => {
    expect(parseQuoteSearchParams({ service: "eot", size: "large", mode: "no-photos", step: "photos" }).mode).toBe(
      "no-photos",
    );
  });

  it("keeps a valid service but starts at step 1 when the size is missing or wrong", () => {
    expect(parseQuoteSearchParams({ service: "regular", mode: "no-photos" })).toEqual({
      service: "regular",
      size: undefined,
      mode: "start",
    });
    expect(parseQuoteSearchParams({ service: "airbnb", size: "medium", step: "photos" })).toEqual({
      service: "airbnb",
      size: undefined,
      mode: "start",
    });
  });

  it("prefills a valid frequency only for regular cleaning", () => {
    expect(parseQuoteSearchParams({ service: "regular", size: "small", frequency: "weekly" })).toEqual({
      service: "regular",
      size: "small",
      frequency: "weekly",
      mode: "start",
    });
    expect(
      parseQuoteSearchParams({ service: "regular", size: "medium", frequency: "fortnightly", mode: "no-photos" }),
    ).toMatchObject({ frequency: "fortnightly", mode: "no-photos" });
    expect(parseQuoteSearchParams({ service: "regular", frequency: "one_off" }).frequency).toBe("one_off");
  });

  it("ignores invalid frequency values and frequency on non-regular services", () => {
    expect(parseQuoteSearchParams({ service: "regular", size: "small", frequency: "biweekly" }).frequency).toBeUndefined();
    expect(parseQuoteSearchParams({ service: "regular", size: "small", frequency: "WEEKLY" }).frequency).toBeUndefined();
    expect(parseQuoteSearchParams({ service: "deep", size: "small", frequency: "weekly" }).frequency).toBeUndefined();
    expect(parseQuoteSearchParams({ service: "airbnb", size: "2b2ba", frequency: "fortnightly" })).toEqual({
      service: "airbnb",
      size: "2b2ba",
      mode: "start",
    });
    expect(parseQuoteSearchParams({ frequency: "weekly" }).frequency).toBeUndefined();
  });

  it("falls back to defaults for unknown or malformed values", () => {
    const fallback = { service: undefined, size: undefined, mode: "start" };
    expect(parseQuoteSearchParams({})).toEqual(fallback);
    expect(parseQuoteSearchParams({ service: "carpets", size: "small", mode: "no-photos" })).toEqual(fallback);
    expect(parseQuoteSearchParams({ service: ["deep", "regular"], size: "small", mode: "no-photos" })).toEqual(fallback);
    expect(parseQuoteSearchParams({ service: "__proto__", size: "toString" })).toEqual(fallback);
    expect(parseQuoteSearchParams({ service: "deep", size: "small", mode: "everything" }).mode).toBe("start");
  });
});

describe("quoteEntryHref", () => {
  it("builds hero links that round-trip through the parser", () => {
    const photos = quoteEntryHref("/quote", { service: "airbnb", size: "3b2ba", mode: "photos" });
    const noPhotos = quoteEntryHref("/homekent/quote", { service: "holiday", size: "small", mode: "no-photos" });
    expect(photos).toBe("/quote?service=airbnb&size=3b2ba&step=photos");
    expect(noPhotos).toBe("/homekent/quote?service=holiday&size=small&mode=no-photos");

    for (const href of [photos, noPhotos]) {
      const params = Object.fromEntries(new URL(href, "https://homekent.co.uk").searchParams);
      expect(parseQuoteSearchParams(params).mode).not.toBe("start");
    }
  });
});
