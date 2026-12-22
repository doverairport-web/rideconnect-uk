import { describe, expect, it } from "vitest";
import {
  basePriceFor,
  calculateEstimate,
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
