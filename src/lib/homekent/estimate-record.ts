import {
  calculateEstimate,
  isServiceId,
  isValidSizeForService,
  normaliseAddons,
  resolveFrequency,
  type AddonSelection,
  type Estimate,
  type FrequencyId,
  type ServiceId,
  type SizeId,
} from "@/lib/homekent/pricing";
import type { AssessmentSource, VisionAssessment } from "@/lib/homekent/vision";

export type QuoteSelection = {
  service: ServiceId;
  size: SizeId;
  addons: Required<AddonSelection>;
  /** Present only for Regular cleaning. */
  frequency?: FrequencyId;
};

/** Persisted as estimate.json next to the photos. */
export type EstimateRecord = {
  id: string;
  createdAt: string;
  selection: QuoteSelection;
  source: AssessmentSource;
  model?: string;
  assessment: VisionAssessment;
  photos: string[];
  /** Server-side diagnostic only; never returned to the browser. */
  aiError?: string;
};

export type ContactDetails = {
  name: string;
  email: string;
  phone: string;
  postcode: string;
  preferredDate: string;
  notes: string;
};

/** Persisted as quote.json once the customer sends the request. */
export type QuoteRecord = {
  id: string;
  submittedAt: string;
  contact: ContactDetails;
  selection: QuoteSelection;
  estimate: Estimate;
  source: AssessmentSource;
  assessment: VisionAssessment;
  photos: string[];
  email: { sent: boolean; sentAt?: string; attached: string[]; notAttached: string[]; error?: string };
};

export function parseSelection(input: {
  service?: unknown;
  size?: unknown;
  addons?: unknown;
  frequency?: unknown;
}): { ok: true; selection: QuoteSelection } | { ok: false; error: string } {
  if (!isServiceId(input.service)) {
    return { ok: false, error: "Please choose a cleaning service." };
  }
  if (!isValidSizeForService(input.service, input.size)) {
    return { ok: false, error: "Please choose a property size for this service." };
  }
  let addons: unknown = input.addons;
  if (typeof addons === "string") {
    try {
      addons = JSON.parse(addons);
    } catch {
      return { ok: false, error: "We couldn't read your extras. Please try again." };
    }
  }
  if (addons !== undefined && addons !== null && typeof addons !== "object") {
    return { ok: false, error: "We couldn't read your extras. Please try again." };
  }
  const frequency = resolveFrequency(input.service, input.frequency);
  return {
    ok: true,
    selection: {
      service: input.service,
      size: input.size,
      addons: normaliseAddons((addons ?? undefined) as AddonSelection | undefined),
      ...(frequency ? { frequency } : {}),
    },
  };
}

export function standardAssessment(summary: string): VisionAssessment {
  return {
    roomsDetected: [],
    conditionLevel: 1,
    suggestedAddons: [],
    summary,
    needsManualQuote: false,
  };
}

export function estimateFor(selection: QuoteSelection, assessment: VisionAssessment): Estimate {
  return calculateEstimate({
    service: selection.service,
    size: selection.size,
    addons: selection.addons,
    frequency: selection.frequency,
    conditionLevel: assessment.conditionLevel,
    needsManualQuote: assessment.needsManualQuote,
  });
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** `today` is YYYY-MM-DD in UK time, injectable for tests. */
export function parseContact(
  body: Record<string, unknown>,
  today = ukToday(),
): { ok: true; contact: ContactDetails } | { ok: false; error: string } {
  const contact: ContactDetails = {
    name: text(body.name, 120),
    email: text(body.email, 200),
    phone: text(body.phone, 40),
    postcode: text(body.postcode, 80),
    preferredDate: text(body.preferredDate, 10),
    notes: text(body.notes, 2000),
  };

  if (!contact.name || !contact.email || !contact.phone || !contact.postcode || !contact.preferredDate) {
    return { ok: false, error: "Please fill in all required fields." };
  }
  if (!EMAIL_PATTERN.test(contact.email)) {
    return { ok: false, error: "Please enter a valid email address." };
  }
  if (contact.phone.replace(/\D/g, "").length < 10) {
    return { ok: false, error: "Please enter a valid UK phone number." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(contact.preferredDate) || Number.isNaN(Date.parse(contact.preferredDate))) {
    return { ok: false, error: "Please choose a valid preferred date." };
  }
  if (contact.preferredDate < today) {
    return { ok: false, error: "Your preferred date can't be in the past." };
  }
  return { ok: true, contact };
}

export function ukToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function formatUkDate(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "Europe/London" }).format(date);
  const day = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(date);
  return `${weekday} ${day}`;
}
