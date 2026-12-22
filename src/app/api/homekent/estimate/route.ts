import {
  estimateFor,
  parseSelection,
  standardAssessment,
  type EstimateRecord,
} from "@/lib/homekent/estimate-record";
import { clientIp, createRateLimiter } from "@/lib/homekent/rate-limit";
import {
  createEstimateDir,
  detectImageType,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  MAX_TOTAL_UPLOAD_BYTES,
  newEstimateId,
  savePhoto,
  writeEstimateJson,
  type ImageType,
} from "@/lib/homekent/uploads";
import {
  assessPhotos,
  fallbackSummary,
  visionEnabled,
  visionModel,
  type AssessmentSource,
  type VisionAssessment,
} from "@/lib/homekent/vision";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const limiter = createRateLimiter({ limit: 12, windowMs: 10 * 60 * 1000 });

function fail(status: number, error: string, headers?: Record<string, string>) {
  return NextResponse.json({ ok: false, error }, { status, headers });
}

export async function POST(request: Request) {
  const rate = limiter.check(clientIp(request));
  if (!rate.allowed) {
    return fail(429, "You've requested a lot of estimates in a short time. Please wait a few minutes and try again.", {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_TOTAL_UPLOAD_BYTES + 512 * 1024) {
    return fail(413, "Your photos are too large to upload together. Please remove a few and try again.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "We couldn't read your upload. Please try again.");
  }

  const parsed = parseSelection({
    service: form.get("service"),
    size: form.get("size"),
    addons: form.get("addons") ?? undefined,
    frequency: form.get("frequency") ?? undefined,
  });
  if (!parsed.ok) return fail(400, parsed.error);
  const { selection } = parsed;

  const files = form.getAll("photos").filter((entry): entry is File => typeof entry === "object" && entry !== null && "arrayBuffer" in entry);
  if (files.length > MAX_PHOTOS) {
    return fail(400, `Please upload no more than ${MAX_PHOTOS} photos.`);
  }

  const images: Array<{ data: Buffer; type: ImageType }> = [];
  let total = 0;
  for (const file of files) {
    if (file.size === 0) continue;
    if (file.size > MAX_PHOTO_BYTES) {
      return fail(413, "One of your photos is too large. Please choose a smaller photo.");
    }
    total += file.size;
    if (total > MAX_TOTAL_UPLOAD_BYTES) {
      return fail(413, "Your photos are too large to upload together. Please remove a few and try again.");
    }
    const data = Buffer.from(await file.arrayBuffer());
    const type = detectImageType(data);
    if (!type) {
      return fail(415, "Please upload photos in JPEG, PNG or WebP format.");
    }
    images.push({ data, type });
  }

  const id = newEstimateId();
  const photos: string[] = [];
  try {
    await createEstimateDir(id);
    for (const [index, image] of images.entries()) {
      photos.push(await savePhoto(id, index, image.data, image.type));
    }
  } catch (error) {
    console.error("[homekent/estimate] failed to store photos", error);
    return fail(500, "We couldn't save your photos just now. Please try again, or call us for a quote.");
  }

  let source: AssessmentSource;
  let assessment: VisionAssessment;
  let aiError: string | undefined;

  if (images.length === 0) {
    source = "no-photos";
    assessment = standardAssessment(fallbackSummary("no-photos"));
  } else if (!visionEnabled()) {
    source = "disabled";
    assessment = standardAssessment(fallbackSummary("disabled"));
  } else {
    try {
      assessment = await assessPhotos({
        service: selection.service,
        size: selection.size,
        images: images.map((image) => ({ mimeType: image.type.mimeType, data: image.data })),
      });
      source = "ai";
    } catch (error) {
      aiError = error instanceof Error ? error.message : String(error);
      console.error(`[homekent/estimate] vision failed for ${id}: ${aiError}`);
      source = "error";
      assessment = standardAssessment(fallbackSummary("error"));
    }
  }

  const record: EstimateRecord = {
    id,
    createdAt: new Date().toISOString(),
    selection,
    source,
    ...(source === "ai" ? { model: visionModel() } : {}),
    assessment,
    photos,
    ...(aiError ? { aiError } : {}),
  };

  try {
    await writeEstimateJson(id, "estimate.json", record);
  } catch (error) {
    console.error("[homekent/estimate] failed to write estimate.json", error);
    return fail(500, "We couldn't save your estimate just now. Please try again, or call us for a quote.");
  }

  return NextResponse.json({
    ok: true,
    estimateId: id,
    source,
    aiEnabled: source === "ai",
    photoCount: photos.length,
    assessment,
    estimate: estimateFor(selection, assessment),
  });
}
