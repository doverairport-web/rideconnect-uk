import {
  isConditionLevel,
  SERVICE_LABELS,
  SIZE_LABELS,
  type ConditionLevel,
  type ServiceId,
  type SizeId,
} from "@/lib/homekent/pricing";

export const SUGGESTABLE_ADDONS = ["oven", "fridge", "linen"] as const;
export type SuggestableAddon = (typeof SUGGESTABLE_ADDONS)[number];

/** Structured output from the vision model — it never contains prices. */
export type VisionAssessment = {
  roomsDetected: string[];
  conditionLevel: ConditionLevel;
  suggestedAddons: SuggestableAddon[];
  summary: string;
  needsManualQuote: boolean;
};

/**
 * - `ai`: photos assessed by the vision model
 * - `disabled`: no OPENAI_API_KEY yet — standard-condition guide
 * - `error`: model call failed — standard-condition guide
 * - `no-photos`: customer skipped photos — standard-condition guide
 */
export type AssessmentSource = "ai" | "disabled" | "error" | "no-photos";

export type VisionImage = {
  mimeType: string;
  data: Buffer;
};

const MAX_LIST_ITEMS = 12;
const MAX_TEXT = 600;

const ASSESSMENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["roomsDetected", "conditionLevel", "suggestedAddons", "summary", "needsManualQuote"],
  properties: {
    roomsDetected: {
      type: "array",
      items: { type: "string" },
      description: "Rooms or areas visible, e.g. 'kitchen', 'bathroom', 'bedroom'.",
    },
    conditionLevel: {
      type: "integer",
      enum: [1, 2, 3, 4],
      description:
        "1 standard/lived-in, 2 moderate build-up, 3 heavy soiling/grease/limescale, 4 extreme, hoarding, post-renovation/builders' dust, biohazard, or photos unclear/unusable.",
    },
    suggestedAddons: {
      type: "array",
      items: { type: "string", enum: [...SUGGESTABLE_ADDONS] },
      description: "Only suggest 'oven' for visibly dirty ovens, 'fridge' for a visibly dirty fridge interior, 'linen' if beds clearly need changing.",
    },
    summary: {
      type: "string",
      description: "Two or three short, friendly sentences in British English describing what was observed. No prices.",
    },
    needsManualQuote: {
      type: "boolean",
      description: "True if level 4, or if the photos do not show the property clearly enough to assess.",
    },
  },
} as const;

function systemPrompt(): string {
  return [
    "You assess photos of homes for HomeKent, a professional cleaning company in Dover and East Kent, UK.",
    "Your only job is to judge how much cleaning effort the property needs compared with a typical lived-in home.",
    "Never mention prices, money, hourly rates or discounts — pricing is calculated separately.",
    "Write the summary in natural British English (e.g. 'colour', 'organise', 'hob', 'worktop'), addressed politely to the customer, in two or three short sentences.",
    "Do not describe people, identify anyone, or comment on personal belongings beyond clutter that affects cleaning.",
    "If photos are blurry, too dark, not of a property interior, or too few to judge, set conditionLevel 4 and needsManualQuote true and say so kindly in the summary.",
  ].join(" ");
}

function userPrompt(service: ServiceId, size: SizeId, photoCount: number): string {
  return `Service requested: ${SERVICE_LABELS[service]}. Property size: ${SIZE_LABELS[size]}. ${photoCount} photo(s) attached. Assess the cleaning condition.`;
}

function cleanText(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Validates untrusted model output; returns null if it is not usable. */
export function parseVisionAssessment(raw: unknown): VisionAssessment | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;

  const level = typeof value.conditionLevel === "string" ? Number(value.conditionLevel) : value.conditionLevel;
  if (!isConditionLevel(level)) return null;

  const summary = cleanText(value.summary);
  if (!summary) return null;

  const rooms = Array.isArray(value.roomsDetected)
    ? value.roomsDetected.map((room) => cleanText(room, 60)).filter(Boolean)
    : [];
  const addons = Array.isArray(value.suggestedAddons)
    ? value.suggestedAddons.filter((addon): addon is SuggestableAddon =>
        (SUGGESTABLE_ADDONS as readonly unknown[]).includes(addon),
      )
    : [];

  const needsManualQuote = value.needsManualQuote === true || level === 4;

  return {
    roomsDetected: [...new Set(rooms)].slice(0, MAX_LIST_ITEMS),
    conditionLevel: level,
    suggestedAddons: [...new Set(addons)],
    summary,
    needsManualQuote,
  };
}

export function visionEnabled(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export function visionModel(): string {
  return process.env.HOMEKENT_VISION_MODEL?.trim() || "gpt-4o-mini";
}

export class VisionError extends Error {}

export async function assessPhotos(options: {
  service: ServiceId;
  size: SizeId;
  images: VisionImage[];
  timeoutMs?: number;
}): Promise<VisionAssessment> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new VisionError("OPENAI_API_KEY is not set.");

  const baseUrl = process.env.OPENAI_BASE_URL?.trim().replace(/\/$/, "") || "https://api.openai.com/v1";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 45_000);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: visionModel(),
        temperature: 0.2,
        max_tokens: 500,
        response_format: {
          type: "json_schema",
          json_schema: { name: "homekent_cleaning_assessment", strict: true, schema: ASSESSMENT_SCHEMA },
        },
        messages: [
          { role: "system", content: systemPrompt() },
          {
            role: "user",
            content: [
              { type: "text", text: userPrompt(options.service, options.size, options.images.length) },
              ...options.images.map((image) => ({
                type: "image_url",
                image_url: {
                  url: `data:${image.mimeType};base64,${image.data.toString("base64")}`,
                  detail: "low",
                },
              })),
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new VisionError(`Vision API returned ${response.status}: ${detail.slice(0, 300)}`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }>;
    };
    const message = payload.choices?.[0]?.message;
    if (!message?.content) {
      throw new VisionError(message?.refusal ? `Vision model refused: ${message.refusal}` : "Vision API returned no content.");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(message.content);
    } catch {
      throw new VisionError("Vision API returned invalid JSON.");
    }
    const assessment = parseVisionAssessment(parsed);
    if (!assessment) throw new VisionError("Vision API returned an unexpected shape.");
    return assessment;
  } catch (error) {
    if (error instanceof VisionError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new VisionError("Vision API timed out.");
    }
    throw new VisionError(error instanceof Error ? error.message : "Vision API request failed.");
  } finally {
    clearTimeout(timer);
  }
}

export function fallbackSummary(source: Exclude<AssessmentSource, "ai">): string {
  switch (source) {
    case "no-photos":
      return "No photos were provided, so this is a standard-condition guide. We'll confirm the price once we've spoken to you or seen the property.";
    case "disabled":
      return "Thanks for your photos. Our automatic photo check isn't switched on yet, so this is a standard-condition guide — a member of our team will review your photos and confirm the price.";
    case "error":
      return "We couldn't check your photos automatically just now, so this is a standard-condition guide — a member of our team will review your photos and confirm the price.";
  }
}
