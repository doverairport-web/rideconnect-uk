import { describe, expect, it } from "vitest";
import {
  basePriceFor,
  calculateEstimate,
  formatGbp,
  FREQUENCY_BADGES,
  FREQUENCY_LABELS,
  isValidSizeForService,
  normaliseAddons,
  PricingError,
  roundToNearest5,
  SERVICE_IDS,
  sizesForService,
  standardEstimate,
  type PricedEstimate,
  type ServiceId,
  type SizeId,
} from "./pricing";

function priced(input: Parameters<typeof calculateEstimate>[0]): PricedEstimate {
  const result = calculateEstimate(input);
  if (result.kind !== "priced") throw new Error("expected priced estimate");
  return result;
}

describe("base prices", () => {
  const table: Array<[ServiceId, SizeId, number]> = [
    ["regular", "small", 66],
    ["regular", "medium", 88],
    ["regular", "large", 110],
    ["deep", "small", 200],
    ["deep", "medium", 265],
    ["deep", "large", 335],
    ["airbnb", "1b1ba", 55],
    ["airbnb", "2b1ba", 62],
    ["airbnb", "2b2ba", 75],
    ["airbnb", "3b2ba", 88],
    ["eot", "small", 240],
    ["eot", "medium", 310],
    ["eot", "large", 390],
    ["holiday", "small", 85],
    ["holiday", "medium", 115],
    ["holiday", "large", 145],
  ];

  it.each(table)("%s / %s costs £%i at standard condition", (service, size, price) => {
    expect(basePriceFor(service, size)).toBe(price);
    const estimate = priced({ service, size, conditionLevel: 1 });
    expect(estimate.midpoint).toBe(price);
    expect(estimate.conditionAdjustment).toBe(0);
    expect(estimate.breakdown).toHaveLength(1);
    expect(estimate.hours).toBeGreaterThan(0);
  });

  it("rejects sizes that do not belong to the service", () => {
    expect(isValidSizeForService("airbnb", "small")).toBe(false);
    expect(isValidSizeForService("deep", "2b2ba")).toBe(false);
    expect(() => calculateEstimate({ service: "airbnb", size: "small", conditionLevel: 1 })).toThrow(
      PricingError,
    );
    expect(() => calculateEstimate({ service: "eot", size: "3b2ba", conditionLevel: 1 })).toThrow(
      PricingError,
    );
  });

  it("rejects unknown services and condition levels", () => {
    expect(() =>
      calculateEstimate({ service: "windows" as ServiceId, size: "small", conditionLevel: 1 }),
    ).toThrow(PricingError);
    expect(() =>
      calculateEstimate({ service: "deep", size: "small", conditionLevel: 5 as 1 }),
    ).toThrow(PricingError);
  });
});

describe("condition levels", () => {
  it("level 1 applies 1.0×", () => {
    const e = priced({ service: "deep", size: "small", conditionLevel: 1 });
    expect(e.multiplier).toBe(1);
    expect(e.midpoint).toBe(200);
    expect(e.min).toBe(180);
    expect(e.max).toBe(220);
  });

  it("level 2 applies 1.2×", () => {
    const e = priced({ service: "deep", size: "small", conditionLevel: 2 });
    expect(e.multiplier).toBe(1.2);
    expect(e.conditionAdjustment).toBe(40);
    expect(e.midpoint).toBe(240);
    expect(e.min).toBe(215);
    expect(e.max).toBe(265);
    expect(e.breakdown[1]).toEqual({ label: "Moderate condition (×1.2)", amount: 40 });
  });

  it("level 3 applies 1.45×", () => {
    const e = priced({ service: "eot", size: "large", conditionLevel: 3 });
    expect(e.multiplier).toBe(1.45);
    expect(e.midpoint).toBe(565.5);
    expect(e.conditionAdjustment).toBe(175.5);
    expect(e.min).toBe(510);
    expect(e.max).toBe(620);
  });

  it("level 4 never returns a price", () => {
    const e = calculateEstimate({
      service: "deep",
      size: "large",
      conditionLevel: 4,
      addons: { oven: true },
    });
    expect(e.kind).toBe("manual");
    expect(e).not.toHaveProperty("min");
    expect(e).not.toHaveProperty("midpoint");
  });

  it("needsManualQuote forces manual review at any level", () => {
    const e = calculateEstimate({
      service: "regular",
      size: "small",
      conditionLevel: 1,
      needsManualQuote: true,
    });
    expect(e.kind).toBe("manual");
  });

  it("scales hours with the condition multiplier", () => {
    const l1 = priced({ service: "regular", size: "medium", conditionLevel: 1 });
    const l3 = priced({ service: "regular", size: "medium", conditionLevel: 3 });
    expect(l1.hours).toBe(4);
    expect(l3.hours).toBe(6);
  });
});

describe("add-ons", () => {
  it("adds fixed prices without applying the condition multiplier", () => {
    const e = priced({
      service: "regular",
      size: "small",
      conditionLevel: 2,
      addons: { oven: true, fridge: true, sameDay: true },
    });
    expect(e.addonsTotal).toBe(45 + 25 + 20);
    expect(e.midpoint).toBe(66 * 1.2 + 90);
    expect(e.breakdown.map((l) => l.label)).toEqual([
      "Regular cleaning — 1–2 bed / 1 bath",
      "Moderate condition (×1.2)",
      "Oven detail",
      "Inside fridge/freezer",
      "Same-day / urgent",
    ]);
  });

  it("charges linen at £10 per bed", () => {
    const e = priced({
      service: "airbnb",
      size: "3b2ba",
      conditionLevel: 1,
      addons: { linen: true, linenBeds: 3 },
    });
    expect(e.addonsTotal).toBe(30);
    expect(e.midpoint).toBe(118);
    expect(e.breakdown[1]).toEqual({ label: "Linen & bedding (3 beds)", amount: 30 });
  });

  it("ignores bed count when linen is not selected and clamps bad values", () => {
    expect(normaliseAddons({ linen: false, linenBeds: 4 }).linenBeds).toBe(0);
    expect(normaliseAddons({ linen: true, linenBeds: 0 }).linenBeds).toBe(1);
    expect(normaliseAddons({ linen: true, linenBeds: 99 }).linenBeds).toBe(10);
    expect(normaliseAddons({ linen: true, linenBeds: Number.NaN }).linenBeds).toBe(1);
    expect(normaliseAddons({ linen: true, linenBeds: 2.7 }).linenBeds).toBe(2);
  });

  it("adds add-on time to the hours estimate", () => {
    const e = priced({
      service: "regular",
      size: "small",
      conditionLevel: 1,
      addons: { oven: true, linen: true, linenBeds: 2 },
    });
    expect(e.hours).toBe(5);
  });
});

describe("±10% range rounding", () => {
  it("rounds to the nearest £5", () => {
    expect(roundToNearest5(59.4)).toBe(60);
    expect(roundToNearest5(72.6)).toBe(75);
    expect(roundToNearest5(62.5)).toBe(65);
    expect(roundToNearest5(57.4)).toBe(55);
  });

  it("produces a range around the midpoint", () => {
    const e = priced({ service: "regular", size: "small", conditionLevel: 1 });
    expect(e.min).toBe(60);
    expect(e.max).toBe(75);

    const airbnb = priced({ service: "airbnb", size: "2b1ba", conditionLevel: 2 });
    expect(airbnb.midpoint).toBe(74.4);
    expect(airbnb.min).toBe(65);
    expect(airbnb.max).toBe(80);
  });

  it("always yields min ≤ midpoint ≤ max on £5 boundaries", () => {
    for (const service of ["regular", "deep", "eot", "holiday"] as const) {
      for (const size of ["small", "medium", "large"] as const) {
        for (const conditionLevel of [1, 2, 3] as const) {
          const e = priced({ service, size, conditionLevel, addons: { oven: true } });
          expect(e.min % 5).toBe(0);
          expect(e.max % 5).toBe(0);
          expect(e.min).toBeLessThanOrEqual(e.midpoint);
          expect(e.max).toBeGreaterThanOrEqual(e.midpoint);
        }
      }
    }
  });
});

describe("standardEstimate (no-photo and hero guide price)", () => {
  it("matches a Level 1 calculation for every service and size", () => {
    for (const service of SERVICE_IDS) {
      for (const size of sizesForService(service)) {
        expect(standardEstimate(service, size)).toEqual(calculateEstimate({ service, size, conditionLevel: 1 }));
      }
    }
  });

  it("shows the ±10% range rounded to the nearest £5 with no condition uplift", () => {
    const regular = standardEstimate("regular", "small");
    expect([regular.min, regular.max, regular.hours]).toEqual([60, 75, 3]);
    expect(regular.multiplier).toBe(1);
    expect(regular.conditionAdjustment).toBe(0);

    const airbnb = standardEstimate("airbnb", "2b2ba");
    expect([airbnb.min, airbnb.max]).toEqual([70, 85]);
  });

  it("itemises the base service and selected extras", () => {
    const estimate = standardEstimate("deep", "medium", { oven: true, linen: true, linenBeds: 2 });
    expect(estimate.breakdown).toEqual([
      { label: "Deep cleaning — 3 bed / 1–2 bath", amount: 265 },
      { label: "Oven detail", amount: 45 },
      { label: "Linen & bedding (2 beds)", amount: 20 },
    ]);
    expect(estimate.midpoint).toBe(330);
    expect([estimate.min, estimate.max]).toEqual([295, 365]);
  });

  it("rejects sizes that do not belong to the service", () => {
    expect(() => standardEstimate("airbnb", "small")).toThrow(PricingError);
  });
});

describe("regular cleaning frequency", () => {
  it("uses British English labels and savings badges", () => {
    expect(FREQUENCY_LABELS.weekly).toBe("Weekly");
    expect(FREQUENCY_LABELS.fortnightly).toBe("Fortnightly");
    expect(FREQUENCY_LABELS.one_off).toBe("One-off");
    expect(FREQUENCY_BADGES.weekly).toBe("Save 15%");
    expect(FREQUENCY_BADGES.fortnightly).toBe("Save 10%");
    expect(formatGbp(-9.9)).toBe("−£9.90");
  });

  it("defaults to one-off with the standard base price", () => {
    const small = priced({ service: "regular", size: "small", conditionLevel: 1 });
    expect(small.frequency).toBe("one_off");
    expect(small.frequencyDiscount).toBe(0);
    expect(small.basePrice).toBe(66);
    expect(small.midpoint).toBe(66);
    expect(small.breakdown).toEqual([{ label: "Regular cleaning — 1–2 bed / 1 bath", amount: 66 }]);

    expect(priced({ service: "regular", size: "medium", conditionLevel: 1 }).midpoint).toBe(88);
    expect(priced({ service: "regular", size: "large", conditionLevel: 1 }).midpoint).toBe(110);
  });

  it("takes 15% off the regular base price for weekly visits", () => {
    const e = priced({ service: "regular", size: "small", conditionLevel: 1, frequency: "weekly" });
    expect(e.frequency).toBe("weekly");
    expect(e.frequencyDiscount).toBe(9.9);
    expect(e.midpoint).toBe(56.1);
    expect(e.min).toBe(50);
    expect(e.max).toBe(60);
    expect(e.breakdown).toEqual([
      { label: "Regular cleaning — 1–2 bed / 1 bath", amount: 66 },
      { label: "Weekly discount (−15%)", amount: -9.9 },
    ]);
  });

  it("takes 10% off the regular base price for fortnightly visits", () => {
    const e = priced({ service: "regular", size: "medium", conditionLevel: 1, frequency: "fortnightly" });
    expect(e.frequencyDiscount).toBe(8.8);
    expect(e.midpoint).toBe(79.2);
    expect(e.min).toBe(70);
    expect(e.max).toBe(85);
    expect(e.breakdown[1]).toEqual({ label: "Fortnightly discount (−10%)", amount: -8.8 });
  });

  it("applies the condition multiplier after the frequency discount and leaves add-ons unchanged", () => {
    const e = priced({
      service: "regular",
      size: "small",
      conditionLevel: 2,
      frequency: "weekly",
      addons: { oven: true, fridge: true, sameDay: true },
    });
    expect(e.frequencyDiscount).toBe(9.9);
    expect(e.conditionAdjustment).toBe(11.22);
    expect(e.addonsTotal).toBe(90);
    expect(e.midpoint).toBe(157.32);
    expect(e.min).toBe(140);
    expect(e.max).toBe(175);
    expect(e.breakdown.map((line) => line.label)).toEqual([
      "Regular cleaning — 1–2 bed / 1 bath",
      "Weekly discount (−15%)",
      "Moderate condition (×1.2)",
      "Oven detail",
      "Inside fridge/freezer",
      "Same-day / urgent",
    ]);
  });

  it("ignores frequency discounts for every non-regular service", () => {
    for (const service of ["deep", "eot", "holiday"] as const) {
      for (const size of ["small", "medium", "large"] as const) {
        const baseline = priced({ service, size, conditionLevel: 1 });
        const spoofed = priced({ service, size, conditionLevel: 1, frequency: "weekly" });
        expect(spoofed.midpoint).toBe(baseline.midpoint);
        expect(spoofed.frequency).toBeUndefined();
        expect(spoofed.frequencyDiscount).toBe(0);
        expect(spoofed.breakdown).toEqual(baseline.breakdown);
      }
    }
    const airbnb = priced({ service: "airbnb", size: "2b2ba", conditionLevel: 1, frequency: "fortnightly" });
    expect(airbnb.midpoint).toBe(75);
    expect(airbnb.frequency).toBeUndefined();
  });

  it("treats unknown frequency values as one-off for regular cleaning", () => {
    const e = priced({ service: "regular", size: "small", conditionLevel: 1, frequency: "biweekly" });
    expect(e.frequency).toBe("one_off");
    expect(e.midpoint).toBe(66);
  });

  it("keeps the ±10% range on £5 boundaries after a frequency discount", () => {
    for (const size of ["small", "medium", "large"] as const) {
      for (const frequency of ["weekly", "fortnightly", "one_off"] as const) {
        const e = priced({ service: "regular", size, conditionLevel: 1, frequency, addons: { oven: true } });
        expect(e.min % 5).toBe(0);
        expect(e.max % 5).toBe(0);
        expect(e.min).toBeLessThanOrEqual(e.midpoint);
        expect(e.max).toBeGreaterThanOrEqual(e.midpoint);
      }
    }
  });

  it("passes frequency through the no-photo standard estimate", () => {
    const weekly = standardEstimate("regular", "large", undefined, "weekly");
    expect(weekly.midpoint).toBe(93.5);
    expect(weekly.frequencyDiscount).toBe(16.5);
    expect(standardEstimate("deep", "small", undefined, "weekly").midpoint).toBe(200);
  });
});
