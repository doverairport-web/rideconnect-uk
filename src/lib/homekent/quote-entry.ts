import { isServiceId, isValidSizeForService, type ServiceId, type SizeId } from "@/lib/homekent/pricing";

/** Where the quote wizard opens: the start, the photo step, or the no-photo estimate. */
export type QuoteEntryMode = "start" | "photos" | "no-photos";

export type QuoteEntry = {
  service?: ServiceId;
  size?: SizeId;
  mode: QuoteEntryMode;
};

type SearchParamValue = string | string[] | undefined;

export type QuoteSearchParams = {
  service?: SearchParamValue;
  size?: SearchParamValue;
  mode?: SearchParamValue;
  step?: SearchParamValue;
};

function single(value: SearchParamValue): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Validates `/quote?service=&size=&mode=no-photos|step=photos`. Anything
 * unknown is dropped; skipping ahead needs both a valid service and a size
 * that belongs to it, otherwise the wizard starts at step 1.
 */
export function parseQuoteSearchParams(params: QuoteSearchParams): QuoteEntry {
  const rawService = single(params.service);
  const service = isServiceId(rawService) ? rawService : undefined;
  const rawSize = single(params.size);
  const size = service && isValidSizeForService(service, rawSize) ? rawSize : undefined;

  let mode: QuoteEntryMode = "start";
  if (service && size) {
    if (single(params.mode) === "no-photos") mode = "no-photos";
    else if (single(params.step) === "photos") mode = "photos";
  }
  return { service, size, mode };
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
