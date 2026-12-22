import { HOMEKENT_EMAIL, HOMEKENT_NAME } from "@/lib/homekent/brand";
import { homekentSmtpConfigured, sendHomekentEmail } from "@/lib/homekent/email";
import {
  estimateFor,
  parseContact,
  parseSelection,
  standardAssessment,
  type ContactDetails,
  type EstimateRecord,
  type QuoteRecord,
  type QuoteSelection,
} from "@/lib/homekent/estimate-record";
import { attachmentLimitBytes, buildQuoteEmail, splitAttachments } from "@/lib/homekent/quote-email";
import { clientIp, createRateLimiter } from "@/lib/homekent/rate-limit";
import {
  claimQuoteSend,
  createEstimateDir,
  estimateDir,
  isValidEstimateId,
  listPhotos,
  markQuoteSent,
  readEstimateJson,
  releaseQuoteSend,
  writeEstimateJson,
} from "@/lib/homekent/uploads";
import { fallbackSummary } from "@/lib/homekent/vision";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const limiter = createRateLimiter({ limit: 8, windowMs: 10 * 60 * 1000 });

const FS_ERROR_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOSPC", "EROFS", "EISDIR", "ENOTDIR", "EMFILE"]);

type QuoteBody = {
  name?: string;
  email?: string;
  phone?: string;
  service?: string;
  message?: string;
};

type PhotoQuoteBody = {
  estimateId?: unknown;
  service?: unknown;
  size?: unknown;
  addons?: unknown;
  frequency?: unknown;
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  postcode?: unknown;
  preferredDate?: unknown;
  notes?: unknown;
};

function quoteRecipient(): string {
  return (
    process.env.HOMEKENT_QUOTE_EMAIL?.trim() ||
    process.env.HOMEKENT_EMAIL?.trim() ||
    HOMEKENT_EMAIL
  );
}

async function handlePhotoQuote(body: PhotoQuoteBody) {
  if (!isValidEstimateId(body.estimateId)) {
    return NextResponse.json(
      { ok: false, error: "Your estimate has expired. Please start a new quote." },
      { status: 400 },
    );
  }
  const id = body.estimateId;

  const contactResult = parseContact(body as Record<string, unknown>);
  if (!contactResult.ok) {
    return NextResponse.json({ ok: false, error: contactResult.error }, { status: 400 });
  }

  const stored = await readEstimateJson<EstimateRecord>(id, "estimate.json");
  if (!stored) {
    return NextResponse.json(
      { ok: false, error: "Your estimate has expired. Please start a new quote." },
      { status: 404 },
    );
  }

  // Customers may tick suggested extras on the estimate screen; the price is
  // always recomputed here from the stored photo assessment.
  const selectionResult =
    body.service === undefined
      ? ({ ok: true, selection: stored.selection } as const)
      : parseSelection({
          service: body.service,
          size: body.size,
          addons: body.addons,
          frequency: body.frequency,
        });
  if (!selectionResult.ok) {
    return NextResponse.json({ ok: false, error: selectionResult.error }, { status: 400 });
  }

  return sendOnce(id, stored, selectionResult.selection, contactResult.contact);
}

type NoPhotoQuoteBody = PhotoQuoteBody & { mode?: unknown; requestId?: unknown };

/**
 * Instant estimate without photos. The browser generates `requestId` once per
 * request so retries hit the same send lock; the price is always recalculated
 * here at standard condition, and any totals the client sends are ignored.
 */
async function handleNoPhotoQuote(body: NoPhotoQuoteBody) {
  if (!isValidEstimateId(body.requestId)) {
    return NextResponse.json(
      { ok: false, error: "Something went wrong preparing your request. Please refresh the page and try again." },
      { status: 400 },
    );
  }
  const id = body.requestId;

  const selectionResult = parseSelection({
    service: body.service,
    size: body.size,
    addons: body.addons,
    frequency: body.frequency,
  });
  if (!selectionResult.ok) {
    return NextResponse.json({ ok: false, error: selectionResult.error }, { status: 400 });
  }
  const contactResult = parseContact(body as Record<string, unknown>);
  if (!contactResult.ok) {
    return NextResponse.json({ ok: false, error: contactResult.error }, { status: 400 });
  }

  await createEstimateDir(id);
  const existing = await readEstimateJson<EstimateRecord>(id, "estimate.json");
  if (existing && existing.source !== "no-photos") {
    return NextResponse.json(
      { ok: false, error: "Something went wrong preparing your request. Please refresh the page and try again." },
      { status: 409 },
    );
  }
  const stored: EstimateRecord = existing ?? {
    id,
    createdAt: new Date().toISOString(),
    selection: selectionResult.selection,
    source: "no-photos",
    assessment: standardAssessment(fallbackSummary("no-photos")),
    photos: [],
  };
  if (!existing) await writeEstimateJson(id, "estimate.json", stored);

  return sendOnce(id, stored, selectionResult.selection, contactResult.contact);
}

async function sendOnce(id: string, stored: EstimateRecord, selection: QuoteSelection, contact: ContactDetails) {
  const claim = await claimQuoteSend(id);
  if (claim === "busy") {
    return NextResponse.json(
      {
        ok: false,
        error: "We're still sending your request. Please wait a moment and try again.",
      },
      { status: 409, headers: { "Retry-After": "10" } },
    );
  }
  if (claim === "sent") {
    return NextResponse.json({
      ok: true,
      reference: id,
      message: "We've already received this request — we'll be in touch shortly.",
    });
  }

  try {
    return await sendQuote(id, stored, selection, contact);
  } catch (error) {
    await releaseQuoteSend(id).catch(() => undefined);
    throw error;
  }
}

async function sendQuote(
  id: string,
  stored: EstimateRecord,
  selection: QuoteSelection,
  contact: ContactDetails,
) {
  const photos = await listPhotos(id);
  const { attached, notAttached } = splitAttachments(photos, attachmentLimitBytes());

  const record: QuoteRecord = {
    id,
    submittedAt: new Date().toISOString(),
    contact,
    selection,
    estimate: estimateFor(selection, stored.assessment),
    source: stored.source,
    assessment: stored.assessment,
    photos: photos.map((photo) => photo.filename),
    email: {
      sent: false,
      attached: attached.map((photo) => photo.filename),
      notAttached: notAttached.map((photo) => photo.filename),
    },
  };

  await writeEstimateJson(id, "quote.json", record);

  try {
    if (!homekentSmtpConfigured()) {
      throw new Error("HomeKent email is not configured on the server.");
    }
    const email = buildQuoteEmail(record, { notAttached, uploadDir: estimateDir(id) });
    await sendHomekentEmail({
      to: quoteRecipient(),
      subject: email.subject,
      text: email.text,
      replyTo: record.contact.email,
      attachments: attached.map((photo) => ({
        filename: `${id}-${photo.filename}`,
        path: photo.path,
        contentType: photo.mimeType,
      })),
    });
  } catch (error) {
    record.email = {
      ...record.email,
      error: error instanceof Error ? error.message : String(error),
    };
    await writeEstimateJson(id, "quote.json", record).catch(() => undefined);
    console.error(`[homekent/quote] email failed for ${id}: ${record.email.error}`);
    throw error;
  }

  // The email is out: never let a bookkeeping failure trigger a resend.
  record.email = { ...record.email, sent: true, sentAt: new Date().toISOString() };
  await markQuoteSent(id).catch((error) => console.error(`[homekent/quote] lock update failed for ${id}`, error));
  await writeEstimateJson(id, "quote.json", record).catch((error) =>
    console.error(`[homekent/quote] quote.json update failed for ${id}`, error),
  );

  return NextResponse.json({
    ok: true,
    reference: id,
    message: "Thank you — we've received your request and will be in touch shortly.",
  });
}

function parseBody(body: QuoteBody) {
  const name = body.name?.trim();
  const email = body.email?.trim();
  const phone = body.phone?.trim();
  const service = body.service?.trim();
  const message = body.message?.trim() || "";

  if (!name || !email || !phone || !service) {
    return null;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return null;
  }

  return { name, email, phone, service, message };
}

async function sendQuoteEmail(data: {
  name: string;
  email: string;
  phone: string;
  service: string;
  message: string;
}) {
  if (!homekentSmtpConfigured()) {
    throw new Error("HomeKent email is not configured on the server.");
  }

  const to = quoteRecipient();
  const subject = `${HOMEKENT_NAME} quote request — ${data.service}`;
  const text = [
    `New quote request from ${HOMEKENT_NAME} website`,
    "",
    `Name: ${data.name}`,
    `Email: ${data.email}`,
    `Phone: ${data.phone}`,
    `Service: ${data.service}`,
    data.message ? `Message: ${data.message}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  await sendHomekentEmail({
    to,
    subject,
    text,
    replyTo: data.email,
  });
}

function publicSendError(error: unknown): string {
  if (
    error instanceof SyntaxError ||
    (error instanceof Error &&
      "code" in error &&
      typeof error.code === "string" &&
      FS_ERROR_CODES.has(error.code))
  ) {
    console.error("[homekent/quote] storage error", error);
    return `Could not save your request right now. Please email ${HOMEKENT_EMAIL} or call us instead.`;
  }
  console.error("[homekent/quote] send error", error);
  return `Could not send your message right now. Please email ${HOMEKENT_EMAIL} or call us instead.`;
}

export async function POST(request: Request) {
  const rate = limiter.check(clientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  try {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Please fill in all required fields." },
        { status: 400 },
      );
    }
    if (!raw || typeof raw !== "object") {
      return NextResponse.json(
        { ok: false, error: "Please fill in all required fields." },
        { status: 400 },
      );
    }

    if ("mode" in raw && raw.mode === "no-photos") {
      return await handleNoPhotoQuote(raw as NoPhotoQuoteBody);
    }

    if ("estimateId" in raw) {
      return await handlePhotoQuote(raw as PhotoQuoteBody);
    }

    const body = raw as QuoteBody;
    const data = parseBody(body);

    if (!data) {
      return NextResponse.json(
        { ok: false, error: "Please fill in all required fields." },
        { status: 400 },
      );
    }

    await sendQuoteEmail(data);

    return NextResponse.json({
      ok: true,
      message: "Thank you — we'll be in touch shortly.",
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: publicSendError(error),
      },
      { status: 500 },
    );
  }
}
