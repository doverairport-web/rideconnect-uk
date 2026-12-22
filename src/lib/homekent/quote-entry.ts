import {
  isFrequencyId,
  isServiceId,
  isValidSizeForService,
  type FrequencyId,
  type ServiceId,
  type SizeId,
} from "@/lib/homekent/pricing";

/** Where the quote wizard opens: the start, the photo step, or the no-photo estimate. */
export type QuoteEntryMode = "start" | "photos" | "no-photos";

export type QuoteEntry = {
  service?: ServiceId;
  size?: SizeId;
  frequency?: FrequencyId;
  mode: QuoteEntryMode;
};

type SearchParamValue = string | string[] | undefined;

export type QuoteSearchParams = {
  service?: SearchParamValue;
  size?: SearchParamValue;
  frequency?: SearchParamValue;
  mode?: SearchParamValue;
  step?: SearchParamValue;
};

function single(value: SearchParamValue): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Validates `/quote?service=&size=&frequency=&mode=no-photos|step=photos`.
 * Anything unknown is dropped; skipping ahead needs both a valid service and a
 * size that belongs to it, otherwise the wizard starts at step 1. Frequency is
 * kept only for Regular cleaning.
 */
export function parseQuoteSearchParams(params: QuoteSearchParams): QuoteEntry {
  const rawService = single(params.service);
  const service = isServiceId(rawService) ? rawService : undefined;
  const rawSize = single(params.size);
  const size = service && isValidSizeForService(service, rawSize) ? rawSize : undefined;
  const rawFrequency = single(params.frequency);
  const frequency = service === "regular" && isFrequencyId(rawFrequency) ? rawFrequency : undefined;

  let mode: QuoteEntryMode = "start";
  if (service && size) {
    if (single(params.mode) === "no-photos") mode = "no-photos";
    else if (single(params.step) === "photos") mode = "photos";
  }
  return { service, size, ...(frequency ? { frequency } : {}), mode };
}

export function quoteEntryHref(
  quotePath: string,
  entry: { service: ServiceId; size: SizeId; mode: Exclude<QuoteEntryMode, "start"> },
): string {
  const query = new URLSearchParams({ service: entry.service, size: entry.size });
  if (entry.mode === "no-photos") query.set("mode", "no-photos");
  else query.set("step", "photos");
  return `${quotePath}?${query.toString()}`;
}
