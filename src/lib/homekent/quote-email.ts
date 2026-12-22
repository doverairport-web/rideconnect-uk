import { HOMEKENT_NAME } from "@/lib/homekent/brand";
import { formatUkDate, type QuoteRecord } from "@/lib/homekent/estimate-record";
import {
  ADDON_LABELS,
  CONDITION_LABELS,
  formatFrequencyForOffice,
  formatGbp,
  formatHours,
  SERVICE_LABELS,
  SIZE_LABELS,
} from "@/lib/homekent/pricing";
import type { StoredPhoto } from "@/lib/homekent/uploads";

export const DEFAULT_ATTACHMENT_LIMIT_BYTES = 15 * 1024 * 1024;

export function attachmentLimitBytes(): number {
  const mb = Number(process.env.HOMEKENT_EMAIL_ATTACHMENT_LIMIT_MB);
  return Number.isFinite(mb) && mb >= 0 ? Math.floor(mb * 1024 * 1024) : DEFAULT_ATTACHMENT_LIMIT_BYTES;
}

/** Attaches photos in order until the cumulative size would exceed the limit. */
export function splitAttachments(photos: StoredPhoto[], limitBytes: number) {
  const attached: StoredPhoto[] = [];
  const notAttached: StoredPhoto[] = [];
  let total = 0;
  for (const photo of photos) {
    if (total + photo.size <= limitBytes) {
      attached.push(photo);
      total += photo.size;
    } else {
      notAttached.push(photo);
    }
  }
  return { attached, notAttached };
}

const SOURCE_NOTES: Record<QuoteRecord["source"], string> = {
  ai: "Assessed from photos by vision AI",
  disabled: "AI vision not enabled yet (OPENAI_API_KEY missing) — standard 1.0× guide shown to customer",
  error: "AI vision failed — standard 1.0× guide shown to customer",
  "no-photos": "No photos submitted — standard 1.0× guide shown to customer",
};

export function buildQuoteEmail(
  record: QuoteRecord,
  options: { notAttached: StoredPhoto[]; uploadDir: string },
): { subject: string; text: string } {
  const { contact, selection, estimate, assessment } = record;
  const service = SERVICE_LABELS[selection.service];
  const size = SIZE_LABELS[selection.size];
  const headline =
    estimate.kind === "priced"
      ? `${formatGbp(estimate.min)}–${formatGbp(estimate.max)}`
      : "manual quote needed";
  const noPhotos = record.source === "no-photos" && record.photos.length === 0;

  const lines: string[] = noPhotos
    ? [
        `New instant quote request (no photos) from the ${HOMEKENT_NAME} website`,
        `Reference: ${record.id}`,
        "",
        "*** NO PHOTOS ATTACHED — the customer was shown the standard-condition guide estimate (Level 1, ×1.0). ***",
        "Please check the property's condition with the customer before confirming the price.",
      ]
    : [`New photo quote request from the ${HOMEKENT_NAME} website`, `Reference: ${record.id}`];

  lines.push(
    "",
    "CUSTOMER",
    `Name: ${contact.name}`,
    `Email: ${contact.email}`,
    `Phone: ${contact.phone}`,
    `Postcode / area: ${contact.postcode}`,
    `Preferred date: ${formatUkDate(contact.preferredDate)}`,
  );
  if (contact.notes) lines.push(`Notes: ${contact.notes}`);

  lines.push("", "JOB", `Service: ${service}`, `Property: ${size}`);
  if (selection.service === "regular") {
    lines.push(`Frequency: ${formatFrequencyForOffice(selection.frequency ?? "one_off")}`);
  }
  const extras = (Object.keys(ADDON_LABELS) as Array<keyof typeof ADDON_LABELS>)
    .filter((id) => selection.addons[id])
    .map((id) => (id === "linen" ? `${ADDON_LABELS.linen} × ${selection.addons.linenBeds}` : ADDON_LABELS[id]));
  lines.push(`Extras: ${extras.length ? extras.join(", ") : "none"}`);

  lines.push("", noPhotos ? "STANDARD-CONDITION GUIDE ESTIMATE (NO PHOTOS)" : "ESTIMATE");
  if (estimate.kind === "priced") {
    for (const line of estimate.breakdown) {
      lines.push(`  ${line.label}: ${formatGbp(line.amount)}`);
    }
    if (noPhotos) lines.push("  Condition: Standard (Level 1, ×1.0) — assumed, as no photos were added");
    lines.push(
      `  Midpoint: ${formatGbp(estimate.midpoint)}`,
      `  Range shown to customer: ${formatGbp(estimate.min)} – ${formatGbp(estimate.max)} (±10%, nearest £5)`,
      `  Estimated time: ${formatHours(estimate.hours)}`,
    );
  } else {
    lines.push(
      "  MANUAL QUOTE NEEDED — no automated price was shown to the customer.",
      `  Reason: ${estimate.reason}`,
      `  Base guide for reference: ${formatGbp(estimate.basePrice)} before condition`,
    );
  }

  lines.push(
    "",
    "PHOTO ASSESSMENT",
    `Source: ${SOURCE_NOTES[record.source]}`,
    `Condition: Level ${assessment.conditionLevel} — ${CONDITION_LABELS[assessment.conditionLevel]}`,
  );
  if (assessment.roomsDetected.length) {
    lines.push(`Rooms seen: ${assessment.roomsDetected.join(", ")}`);
  }
  if (assessment.suggestedAddons.length) {
    lines.push(
      `AI-suggested extras: ${assessment.suggestedAddons.map((id) => ADDON_LABELS[id]).join(", ")}`,
    );
  }
  lines.push(`Summary: ${assessment.summary}`);

  lines.push("", "PHOTOS");
  if (record.photos.length === 0) {
    lines.push("No photos submitted.");
  } else {
    lines.push(`${record.photos.length} photo(s) submitted.`);
    if (options.notAttached.length) {
      lines.push(
        `${options.notAttached.length} photo(s) were too large to attach; they are saved on the server:`,
        ...options.notAttached.map((photo) => `  ${photo.path}`),
      );
    }
    lines.push(`Server folder: ${options.uploadDir}`);
  }

  lines.push(
    "",
    noPhotos
      ? "The customer was told this is a standard-condition guide estimate (no photos added) and that the final price is confirmed after review."
      : "The customer was told this is a guide estimate based on their photos and that the final price is confirmed after review.",
  );

  return {
    subject: noPhotos
      ? `${HOMEKENT_NAME} instant quote (no photos) — ${service}, ${size} — ${headline}`
      : `${HOMEKENT_NAME} photo quote — ${service}, ${size} — ${headline}`,
    text: lines.join("\n"),
  };
}
