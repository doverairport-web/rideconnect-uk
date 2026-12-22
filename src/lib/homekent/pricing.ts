/**
 * Deterministic HomeKent pricing engine.
 *
 * Vision AI only ever supplies a condition level and observations; every £
 * figure shown to customers or emailed to the office is derived here from
 * fixed tables. Pure module — safe to import on both client and server.
 */

export const SERVICE_IDS = ["regular", "deep", "airbnb", "eot", "holiday"] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];

export const STANDARD_SIZE_IDS = ["small", "medium", "large"] as const;
export const AIRBNB_SIZE_IDS = ["1b1ba", "2b1ba", "2b2ba", "3b2ba"] as const;
export type StandardSizeId = (typeof STANDARD_SIZE_IDS)[number];
export type AirbnbSizeId = (typeof AIRBNB_SIZE_IDS)[number];
export type SizeId = StandardSizeId | AirbnbSizeId;

export const CONDITION_LEVELS = [1, 2, 3, 4] as const;
export type ConditionLevel = (typeof CONDITION_LEVELS)[number];

export const ADDON_IDS = ["oven", "linen", "fridge", "sameDay"] as const;
export type AddonId = (typeof ADDON_IDS)[number];

export const MAX_LINEN_BEDS = 10;

export type AddonSelection = {
  oven?: boolean;
  linen?: boolean;
  linenBeds?: number;
  fridge?: boolean;
  sameDay?: boolean;
};

export const SERVICE_LABELS: Record<ServiceId, string> = {
  regular: "Regular cleaning",
  deep: "Deep cleaning",
  airbnb: "Airbnb changeover",
  eot: "End of tenancy",
  holiday: "Holiday home care",
};

export const SIZE_LABELS: Record<SizeId, string> = {
  small: "1–2 bed / 1 bath",
  medium: "3 bed / 1–2 bath",
  large: "4+ bed / 2+ bath",
  "1b1ba": "1 bed / 1 bath",
  "2b1ba": "2 bed / 1 bath",
  "2b2ba": "2 bed / 2 bath",
  "3b2ba": "3 bed / 2 bath",
};

export const CONDITION_LABELS: Record<ConditionLevel, string> = {
  1: "Standard",
  2: "Moderate",
  3: "Heavy",
  4: "Extreme / needs review",
};

export const CONDITION_MULTIPLIERS: Record<Exclude<ConditionLevel, 4>, number> = {
  1: 1.0,
  2: 1.2,
  3: 1.45,
};

const STANDARD_BASE_PRICES: Record<Exclude<ServiceId, "airbnb">, Record<StandardSizeId, number>> = {
  regular: { small: 66, medium: 88, large: 110 },
  deep: { small: 200, medium: 265, large: 335 },
  eot: { small: 240, medium: 310, large: 390 },
  holiday: { small: 85, medium: 115, large: 145 },
};

const AIRBNB_BASE_PRICES: Record<AirbnbSizeId, number> = {
  "1b1ba": 55,
  "2b1ba": 62,
  "2b2ba": 75,
  "3b2ba": 88,
};

/** Cleaner-hours at standard condition, used only for the time guide. */
const STANDARD_BASE_HOURS: Record<Exclude<ServiceId, "airbnb">, Record<StandardSizeId, number>> = {
  regular: { small: 3, medium: 4, large: 5 },
  deep: { small: 8, medium: 10.5, large: 13.5 },
  eot: { small: 9.5, medium: 12.5, large: 15.5 },
  holiday: { small: 3.5, medium: 4.5, large: 6 },
};

const AIRBNB_BASE_HOURS: Record<AirbnbSizeId, number> = {
  "1b1ba": 2,
  "2b1ba": 2.5,
  "2b2ba": 3,
  "3b2ba": 3.5,
};

export const ADDON_PRICES = {
  oven: 45,
  linenPerBed: 10,
  fridge: 25,
  sameDay: 20,
} as const;

const ADDON_HOURS = {
  oven: 1.5,
  linenPerBed: 0.25,
  fridge: 0.75,
  sameDay: 0,
} as const;

export const ADDON_LABELS: Record<AddonId, string> = {
  oven: "Oven detail",
  linen: "Linen & bedding",
  fridge: "Inside fridge/freezer",
  sameDay: "Same-day / urgent",
};

export const RANGE_SPREAD = 0.1;

export type PricingInput = {
  service: ServiceId;
  size: SizeId;
  conditionLevel: ConditionLevel;
  addons?: AddonSelection;
  /** AI or staff flag forcing manual review regardless of level. */
  needsManualQuote?: boolean;
};

export type BreakdownLine = {
  label: string;
  amount: number;
};

export type PricedEstimate = {
  kind: "priced";
  service: ServiceId;
  size: SizeId;
  conditionLevel: Exclude<ConditionLevel, 4>;
  multiplier: number;
  basePrice: number;
  conditionAdjustment: number;
  addonsTotal: number;
  midpoint: number;
  min: number;
  max: number;
  hours: number;
  breakdown: BreakdownLine[];
};

export type ManualEstimate = {
  kind: "manual";
  service: ServiceId;
  size: SizeId;
  conditionLevel: ConditionLevel;
  basePrice: number;
  reason: string;
};

export type Estimate = PricedEstimate | ManualEstimate;

export class PricingError extends Error {}

export function isServiceId(value: unknown): value is ServiceId {
  return typeof value === "string" && (SERVICE_IDS as readonly string[]).includes(value);
}

export function isConditionLevel(value: unknown): value is ConditionLevel {
  return typeof value === "number" && (CONDITION_LEVELS as readonly number[]).includes(value);
}

export function sizesForService(service: ServiceId): readonly SizeId[] {
  return service === "airbnb" ? AIRBNB_SIZE_IDS : STANDARD_SIZE_IDS;
}

export function isValidSizeForService(service: ServiceId, size: unknown): size is SizeId {
  return typeof size === "string" && (sizesForService(service) as readonly string[]).includes(size);
}

export function roundToNearest5(value: number): number {
  return Math.round(value / 5) * 5;
}

function roundToHalfHour(value: number): number {
  return Math.round(value * 2) / 2;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function basePriceFor(service: ServiceId, size: SizeId): number {
  if (!isValidSizeForService(service, size)) {
    throw new PricingError(`Size "${size}" is not available for ${SERVICE_LABELS[service]}.`);
  }
  return service === "airbnb"
    ? AIRBNB_BASE_PRICES[size as AirbnbSizeId]
    : STANDARD_BASE_PRICES[service][size as StandardSizeId];
}

function baseHoursFor(service: ServiceId, size: SizeId): number {
  return service === "airbnb"
    ? AIRBNB_BASE_HOURS[size as AirbnbSizeId]
    : STANDARD_BASE_HOURS[service][size as StandardSizeId];
}

export function normaliseAddons(addons: AddonSelection | undefined): Required<AddonSelection> {
  const linen = Boolean(addons?.linen);
  const rawBeds = Number(addons?.linenBeds ?? 0);
  const beds = Number.isFinite(rawBeds) ? Math.floor(rawBeds) : 0;
  const linenBeds = linen ? Math.min(MAX_LINEN_BEDS, Math.max(1, beds || 1)) : 0;
  return {
    oven: Boolean(addons?.oven),
    linen,
    linenBeds,
    fridge: Boolean(addons?.fridge),
    sameDay: Boolean(addons?.sameDay),
  };
}

export function addonLines(addons: AddonSelection | undefined): BreakdownLine[] {
  const a = normaliseAddons(addons);
  const lines: BreakdownLine[] = [];
  if (a.oven) lines.push({ label: ADDON_LABELS.oven, amount: ADDON_PRICES.oven });
  if (a.linen) {
    lines.push({
      label: `${ADDON_LABELS.linen} (${a.linenBeds} ${a.linenBeds === 1 ? "bed" : "beds"})`,
      amount: ADDON_PRICES.linenPerBed * a.linenBeds,
    });
  }
  if (a.fridge) lines.push({ label: ADDON_LABELS.fridge, amount: ADDON_PRICES.fridge });
  if (a.sameDay) lines.push({ label: ADDON_LABELS.sameDay, amount: ADDON_PRICES.sameDay });
  return lines;
}

function addonHours(addons: AddonSelection | undefined): number {
  const a = normaliseAddons(addons);
  return (
    (a.oven ? ADDON_HOURS.oven : 0) +
    (a.linen ? ADDON_HOURS.linenPerBed * a.linenBeds : 0) +
    (a.fridge ? ADDON_HOURS.fridge : 0) +
    (a.sameDay ? ADDON_HOURS.sameDay : 0)
  );
}

export function calculateEstimate(input: PricingInput): Estimate {
  const { service, size, conditionLevel } = input;
  if (!isServiceId(service)) {
    throw new PricingError(`Unknown service "${String(service)}".`);
  }
  if (!isConditionLevel(conditionLevel)) {
    throw new PricingError(`Unknown condition level "${String(conditionLevel)}".`);
  }
  const basePrice = basePriceFor(service, size);

  if (conditionLevel === 4 || input.needsManualQuote) {
    return {
      kind: "manual",
      service,
      size,
      conditionLevel,
      basePrice,
      reason:
        conditionLevel === 4
          ? "The photos suggest an extreme or specialist clean (or the photos were unclear), so a member of our team needs to review them before pricing."
          : "This job needs a quick review by our team before we can give you a price.",
    };
  }

  const multiplier = CONDITION_MULTIPLIERS[conditionLevel];
  const adjustedBase = roundMoney(basePrice * multiplier);
  const conditionAdjustment = roundMoney(adjustedBase - basePrice);
  const extras = addonLines(input.addons);
  const addonsTotal = extras.reduce((sum, line) => sum + line.amount, 0);
  const midpoint = roundMoney(adjustedBase + addonsTotal);

  const breakdown: BreakdownLine[] = [
    { label: `${SERVICE_LABELS[service]} — ${SIZE_LABELS[size]}`, amount: basePrice },
  ];
  if (conditionAdjustment > 0) {
    breakdown.push({
      label: `${CONDITION_LABELS[conditionLevel]} condition (×${multiplier})`,
      amount: conditionAdjustment,
    });
  }
  breakdown.push(...extras);

  return {
    kind: "priced",
    service,
    size,
    conditionLevel,
    multiplier,
    basePrice,
    conditionAdjustment,
    addonsTotal,
    midpoint,
    min: roundToNearest5(midpoint * (1 - RANGE_SPREAD)),
    max: roundToNearest5(midpoint * (1 + RANGE_SPREAD)),
    hours: roundToHalfHour(baseHoursFor(service, size) * multiplier + addonHours(input.addons)),
    breakdown,
  };
}

/** Level 1 (1.0×) guide used whenever there are no photos to assess. */
export function standardEstimate(service: ServiceId, size: SizeId, addons?: AddonSelection): PricedEstimate {
  const estimate = calculateEstimate({ service, size, addons, conditionLevel: 1 });
  if (estimate.kind !== "priced") throw new PricingError("Standard estimates are always priced.");
  return estimate;
}

export function formatGbp(amount: number): string {
  return Number.isInteger(amount) ? `£${amount}` : `£${amount.toFixed(2)}`;
}

export function formatHours(hours: number): string {
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}
