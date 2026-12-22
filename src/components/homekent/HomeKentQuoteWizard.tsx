"use client";

import { HOMEKENT_EMAIL, HOMEKENT_PHONE, homekentTelHref } from "@/lib/homekent/brand";
import { compressPhoto, PhotoReadError } from "@/lib/homekent/compress-image";
import {
  ADDON_LABELS,
  ADDON_PRICES,
  basePriceFor,
  calculateEstimate,
  CONDITION_LABELS,
  DEFAULT_FREQUENCY,
  formatGbp,
  formatHours,
  FREQUENCY_BADGES,
  FREQUENCY_IDS,
  FREQUENCY_LABELS,
  isRecurringFrequency,
  isValidSizeForService,
  MAX_LINEN_BEDS,
  normaliseAddons,
  SERVICE_IDS,
  SERVICE_LABELS,
  SIZE_LABELS,
  sizesForService,
  standardEstimate,
  type AddonSelection,
  type Estimate,
  type FrequencyId,
  type PricedEstimate,
  type ServiceId,
  type SizeId,
} from "@/lib/homekent/pricing";
import type { QuoteEntryMode } from "@/lib/homekent/quote-entry";
import type { AssessmentSource, VisionAssessment } from "@/lib/homekent/vision";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

const MAX_PHOTOS = 8;
const MIN_PHOTOS = 2;

const SERVICE_BLURBS: Record<ServiceId, string> = {
  regular: "Weekly or fortnightly home cleaning",
  deep: "Top-to-bottom one-off clean",
  airbnb: "Guest-ready changeover between stays",
  eot: "Move-out clean for tenants and landlords",
  holiday: "Care visits for second homes and holiday lets",
};

const STEPS = ["Your clean", "Photos", "Your estimate"] as const;

type Step = 0 | 1 | 2 | 3;

type Photo = { id: string; blob: Blob; url: string };

type EstimateResult = {
  estimateId: string;
  source: AssessmentSource;
  assessment: VisionAssessment;
  photoCount: number;
  photosVersion: number;
};

type Addons = Required<AddonSelection>;

type ContactDraft = {
  name: string;
  phone: string;
  email: string;
  postcode: string;
  preferredDate: string;
  notes: string;
};

const NO_ADDONS: Addons = normaliseAddons(undefined);

const EMPTY_CONTACT: ContactDraft = {
  name: "",
  phone: "",
  email: "",
  postcode: "",
  preferredDate: "",
  notes: "",
};

const inputClass =
  "w-full rounded-lg border border-homekent-navy/25 bg-white px-4 py-3 text-base text-homekent-navy placeholder:text-homekent-muted/70 focus:border-homekent-gold focus:outline-none focus:ring-2 focus:ring-homekent-gold/40";

const primaryButton =
  "inline-flex min-h-12 items-center justify-center rounded-lg bg-homekent-gold px-6 py-3 text-sm font-bold uppercase tracking-wide text-homekent-navy shadow-sm transition hover:bg-homekent-gold-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-homekent-navy disabled:cursor-not-allowed disabled:opacity-60";

const secondaryButton =
  "inline-flex min-h-12 items-center justify-center rounded-lg border-2 border-homekent-navy/80 px-5 py-3 text-sm font-bold uppercase tracking-wide text-homekent-navy transition hover:bg-homekent-navy hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-homekent-gold disabled:opacity-60";

function localToday(): string {
  return new Date().toLocaleDateString("en-CA");
}

/** Same shape as server estimate IDs, so the request reuses the send lock on retry. */
function newRequestId(): string {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `hk-${day}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function sourceNotice(source: AssessmentSource): string | null {
  switch (source) {
    case "disabled":
      return "Automatic photo checking isn't switched on yet, so this guide assumes a standard-condition clean. We'll look at your photos and confirm.";
    case "error":
      return "We couldn't check your photos automatically just now, so this guide assumes a standard-condition clean. We'll look at your photos and confirm.";
    case "no-photos":
      return "No photos added, so this guide assumes a standard-condition clean. We'll confirm the price with you personally.";
    default:
      return null;
  }
}

export function HomeKentQuoteWizard({
  initialService,
  initialSize,
  initialFrequency,
  initialMode = "start",
  variant = "page",
  id,
}: {
  initialService?: ServiceId;
  initialSize?: SizeId;
  initialFrequency?: FrequencyId;
  initialMode?: QuoteEntryMode;
  /** `embedded` is the compact homepage hero card; `page` is the standalone `/quote` layout. */
  variant?: "page" | "embedded";
  id?: string;
}) {
  const embedded = variant === "embedded";
  const canSkipAhead = Boolean(initialService && initialSize && isValidSizeForService(initialService, initialSize));
  const entryMode: QuoteEntryMode = canSkipAhead ? initialMode : "start";
  const [step, setStep] = useState<Step>(entryMode === "no-photos" ? 2 : entryMode === "photos" ? 1 : 0);
  const [noPhotos, setNoPhotos] = useState(entryMode === "no-photos");
  const [service, setService] = useState<ServiceId | null>(initialService ?? (embedded ? "regular" : null));
  const [size, setSize] = useState<SizeId | null>(
    canSkipAhead ? (initialSize ?? null) : embedded && !initialService ? "small" : null,
  );
  const [frequency, setFrequency] = useState<FrequencyId>(
    initialService === "regular" || (!initialService && embedded)
      ? (initialFrequency ?? DEFAULT_FREQUENCY)
      : DEFAULT_FREQUENCY,
  );
  const [addons, setAddons] = useState<Addons>(NO_ADDONS);
  const [stepError, setStepError] = useState("");

  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photosVersion, setPhotosVersion] = useState(0);
  const [processing, setProcessing] = useState(0);
  const [photoError, setPhotoError] = useState("");

  const [result, setResult] = useState<EstimateResult | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [reference, setReference] = useState("");
  const contactRef = useRef<ContactDraft>(EMPTY_CONTACT);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const photosRef = useRef<Photo[]>([]);
  const photoSeq = useRef(0);
  const requestIdRef = useRef<string | null>(null);
  photosRef.current = photos;

  useEffect(() => {
    return () => {
      for (const photo of photosRef.current) URL.revokeObjectURL(photo.url);
    };
  }, []);

  const goTo = useCallback((next: Step) => {
    setStep(next);
    setStepError("");
  }, []);

  const stepScrollReady = useRef(false);
  useEffect(() => {
    if (!stepScrollReady.current) {
      stepScrollReady.current = true;
      return;
    }
    const root = rootRef.current;
    const heading = headingRef.current;
    if (!root) return;

    const rect = (heading ?? root).getBoundingClientRect();
    const stickyOffset = window.innerWidth >= 640 ? 144 : 208;
    const headingInView = rect.bottom > stickyOffset && rect.top >= stickyOffset && rect.top < window.innerHeight - 24;
    if (!embedded || !headingInView) {
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    heading?.focus({ preventScroll: true });
  }, [step, embedded]);

  function chooseService(next: ServiceId) {
    setService(next);
    if (size && !isValidSizeForService(next, size)) setSize(null);
    setStepError("");
  }

  function updateAddons(patch: Partial<Addons>) {
    setAddons((current) => normaliseAddons({ ...current, ...patch }));
  }

  function stepOneValid(): boolean {
    if (!service) {
      setStepError("Please choose a cleaning service.");
      return false;
    }
    if (!size || !isValidSizeForService(service, size)) {
      setStepError("Please choose your property size.");
      return false;
    }
    return true;
  }

  function submitStepOne(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stepOneValid()) return;
    setNoPhotos(false);
    goTo(1);
  }

  function showNoPhotoEstimate() {
    if (!stepOneValid()) return;
    setPhotoError("");
    setEstimateError("");
    setSubmitError("");
    setNoPhotos(true);
    goTo(2);
  }

  function addPhotosInstead() {
    setNoPhotos(false);
    setSubmitError("");
    goTo(1);
  }

  async function addFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setPhotoError("");
    const room = MAX_PHOTOS - photosRef.current.length - processing;
    const files = Array.from(fileList).slice(0, Math.max(0, room));
    if (fileList.length > files.length) {
      setPhotoError(`You can add up to ${MAX_PHOTOS} photos.`);
    }
    if (files.length === 0) return;

    setProcessing((count) => count + files.length);
    for (const file of files) {
      try {
        const blob = await compressPhoto(file);
        photoSeq.current += 1;
        const photo = { id: `photo-${photoSeq.current}`, blob, url: URL.createObjectURL(blob) };
        setPhotos((current) => [...current, photo]);
        setPhotosVersion((version) => version + 1);
      } catch (error) {
        setPhotoError(
          error instanceof PhotoReadError ? error.message : "We couldn't add one of your photos. Please try another.",
        );
      } finally {
        setProcessing((count) => count - 1);
      }
    }
  }

  function removePhoto(id: string) {
    setPhotos((current) => {
      const photo = current.find((item) => item.id === id);
      if (photo) URL.revokeObjectURL(photo.url);
      return current.filter((item) => item.id !== id);
    });
    setPhotosVersion((version) => version + 1);
    setPhotoError("");
  }

  async function requestEstimate() {
    if (!service || !size) {
      goTo(0);
      return;
    }
    if (photos.length < MIN_PHOTOS) {
      setPhotoError(`Please add at least ${MIN_PHOTOS} photos — or skip photos to see the standard guide price.`);
      return;
    }

    const version = photosVersion;
    if (result && result.photosVersion === version) {
      setNoPhotos(false);
      goTo(2);
      return;
    }

    setEstimating(true);
    setEstimateError("");
    try {
      const body = new FormData();
      body.set("service", service);
      body.set("size", size);
      body.set("addons", JSON.stringify(addons));
      if (service === "regular") body.set("frequency", frequency);
      photos.forEach((photo, index) => body.append("photos", photo.blob, `photo-${index + 1}.jpg`));
      const response = await fetch("/api/homekent/estimate", { method: "POST", body });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "We couldn't prepare your estimate. Please try again.");
      }
      setResult({
        estimateId: data.estimateId,
        source: data.source,
        assessment: data.assessment,
        photoCount: data.photoCount,
        photosVersion: version,
      });
      setNoPhotos(false);
      goTo(2);
    } catch (error) {
      setEstimateError(
        error instanceof Error && error.message !== "Failed to fetch"
          ? error.message
          : "We couldn't reach our server. Please check your connection and try again.",
      );
    } finally {
      setEstimating(false);
    }
  }

  const estimate: Estimate | null = useMemo(() => {
    if (!result || !service || !size || !isValidSizeForService(service, size)) return null;
    return calculateEstimate({
      service,
      size,
      addons,
      frequency: service === "regular" ? frequency : undefined,
      conditionLevel: result.assessment.conditionLevel,
      needsManualQuote: result.assessment.needsManualQuote,
    });
  }, [result, service, size, addons, frequency]);

  const instantEstimate: PricedEstimate | null = useMemo(() => {
    if (!service || !size || !isValidSizeForService(service, size)) return null;
    return standardEstimate(service, size, addons, service === "regular" ? frequency : undefined);
  }, [service, size, addons, frequency]);

  const liveGuide: PricedEstimate | null = instantEstimate;

  async function submitQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!service || !size || (!noPhotos && !result)) return;
    const form = event.currentTarget;
    const firstInvalid = form.querySelector<HTMLElement>(":invalid");
    if (firstInvalid) {
      form.reportValidity();
      firstInvalid.focus();
      return;
    }

    setSubmitting(true);
    setSubmitError("");
    const data = new FormData(form);
    const contact = {
      name: data.get("name"),
      email: data.get("email"),
      phone: data.get("phone"),
      postcode: data.get("postcode"),
      preferredDate: data.get("preferredDate"),
      notes: data.get("notes"),
    };
    const requestRef = noPhotos || !result ? (requestIdRef.current ??= newRequestId()) : result.estimateId;
    const body = noPhotos
      ? {
          mode: "no-photos",
          requestId: requestRef,
          service,
          size,
          addons,
          ...(service === "regular" ? { frequency } : {}),
          ...contact,
        }
      : {
          estimateId: requestRef,
          service,
          size,
          addons,
          ...(service === "regular" ? { frequency } : {}),
          ...contact,
        };
    try {
      const response = await fetch("/api/homekent/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Something went wrong. Please try again.");
      }
      setReference(payload.reference || requestRef);
      goTo(3);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message !== "Failed to fetch"
          ? error.message
          : "We couldn't reach our server. Please check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      ref={rootRef}
      id={id}
      data-variant={variant}
      className={`w-full min-w-0 scroll-mt-52 rounded-2xl sm:scroll-mt-36 border border-homekent-navy/8 bg-white shadow-xl ${
        embedded ? "ring-1 ring-homekent-gold/40" : ""
      }`}
    >
      {step < 3 ? <StepIndicator step={step} photosSkipped={step === 2 && noPhotos} compact={embedded} /> : null}

      <div className={embedded ? "p-3 sm:p-3.5" : "p-5 sm:p-8"}>
        {step === 0 ? (
          <form onSubmit={submitStepOne} noValidate aria-labelledby="hk-step-heading">
            {embedded ? (
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-homekent-gold">Instant quote</p>
            ) : null}
            <StepHeading ref={headingRef} compact={embedded}>
              What would you like cleaned?
            </StepHeading>

            <fieldset className={embedded ? "mt-2" : "mt-6"}>
              <legend className="text-sm font-bold text-homekent-navy">Service</legend>
              <div className={`mt-2 grid ${embedded ? "grid-cols-2 gap-1.5" : "mt-3 gap-3 sm:grid-cols-2"}`}>
                {SERVICE_IDS.map((serviceId) => (
                  <OptionCard
                    key={serviceId}
                    name="service"
                    value={serviceId}
                    checked={service === serviceId}
                    onChange={() => chooseService(serviceId)}
                    title={SERVICE_LABELS[serviceId]}
                    detail={embedded ? undefined : SERVICE_BLURBS[serviceId]}
                    compact={embedded}
                  />
                ))}
              </div>
            </fieldset>

            {service ? (
              <fieldset className={embedded ? "mt-2" : "mt-8"}>
                <legend className="text-sm font-bold text-homekent-navy">Property size</legend>
                <div
                  className={`mt-2 grid ${
                    embedded
                      ? sizesForService(service).length === 3
                        ? "grid-cols-2 gap-1.5 lg:grid-cols-3"
                        : "grid-cols-2 gap-1.5"
                      : "mt-3 gap-3 sm:grid-cols-2"
                  }`}
                >
                  {sizesForService(service).map((sizeId) => (
                    <OptionCard
                      key={sizeId}
                      name="size"
                      value={sizeId}
                      checked={size === sizeId}
                      onChange={() => {
                        setSize(sizeId);
                        setStepError("");
                      }}
                      title={SIZE_LABELS[sizeId]}
                      detail={embedded ? undefined : `From ${formatGbp(basePriceFor(service, sizeId))}`}
                      compact={embedded}
                    />
                  ))}
                </div>
              </fieldset>
            ) : null}

            {service === "regular" ? (
              <fieldset className={embedded ? "mt-2" : "mt-8"}>
                <legend className="text-sm font-bold text-homekent-navy">Cleaning frequency</legend>
                <div className={`mt-2 grid grid-cols-3 ${embedded ? "gap-1.5" : "mt-3 gap-2"}`}>
                  {FREQUENCY_IDS.map((frequencyId) => (
                    <FrequencyPill
                      key={frequencyId}
                      value={frequencyId}
                      checked={frequency === frequencyId}
                      onChange={() => {
                        setFrequency(frequencyId);
                        setStepError("");
                      }}
                      compact={embedded}
                    />
                  ))}
                </div>
              </fieldset>
            ) : null}

            <fieldset className={embedded ? "mt-2" : "mt-8"}>
              <legend className="text-sm font-bold text-homekent-navy">
                Extras <span className="font-normal text-homekent-muted">(optional)</span>
              </legend>
              <div className={`${embedded ? "mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2" : "mt-3 space-y-2"}`}>
                <AddonCheckbox
                  id="oven"
                  label={ADDON_LABELS.oven}
                  price={`+${formatGbp(ADDON_PRICES.oven)}`}
                  checked={addons.oven}
                  onChange={(checked) => updateAddons({ oven: checked })}
                  compact={embedded}
                />
                <div className="rounded-lg border border-homekent-navy/10">
                  <AddonCheckbox
                    id="linen"
                    label={ADDON_LABELS.linen}
                    price={`+${formatGbp(ADDON_PRICES.linenPerBed)}/bed`}
                    checked={addons.linen}
                    onChange={(checked) => updateAddons({ linen: checked, linenBeds: addons.linenBeds || 1 })}
                    bare
                    compact={embedded}
                  />
                  {addons.linen ? (
                    <div className="flex items-center gap-3 border-t border-homekent-navy/10 px-4 py-3">
                      <label htmlFor="hk-linen-beds" className="text-sm text-homekent-navy">
                        Number of beds
                      </label>
                      <select
                        id="hk-linen-beds"
                        name="linenBeds"
                        value={addons.linenBeds}
                        onChange={(event) => updateAddons({ linenBeds: Number(event.target.value) })}
                        className="min-h-11 rounded-lg border border-homekent-navy/25 bg-white px-3 text-base text-homekent-navy focus:border-homekent-gold focus:outline-none focus:ring-2 focus:ring-homekent-gold/40"
                      >
                        {Array.from({ length: MAX_LINEN_BEDS }, (_, index) => index + 1).map((count) => (
                          <option key={count} value={count}>
                            {count}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </div>
                <AddonCheckbox
                  id="fridge"
                  label={ADDON_LABELS.fridge}
                  price={`+${formatGbp(ADDON_PRICES.fridge)}`}
                  checked={addons.fridge}
                  onChange={(checked) => updateAddons({ fridge: checked })}
                  compact={embedded}
                />
                <AddonCheckbox
                  id="sameDay"
                  label={ADDON_LABELS.sameDay}
                  price={`+${formatGbp(ADDON_PRICES.sameDay)}`}
                  checked={addons.sameDay}
                  onChange={(checked) => updateAddons({ sameDay: checked })}
                  compact={embedded}
                />
              </div>
            </fieldset>

            {embedded && liveGuide ? (
              <div className="mt-2 rounded-xl bg-homekent-navy px-3.5 py-2 text-white" aria-live="polite">
                <p className="text-[11px] font-bold uppercase tracking-wider text-homekent-gold">Standard guide price</p>
                <p className="font-serif text-xl font-bold">
                  {formatGbp(liveGuide.min)} – {formatGbp(liveGuide.max)}
                </p>
                <p className="text-xs text-white/75">
                  About {formatHours(liveGuide.hours)} · standard condition
                  {isRecurringFrequency(liveGuide.frequency)
                    ? ` · ${FREQUENCY_LABELS[liveGuide.frequency].toLowerCase()}, per visit`
                    : ""}
                  {liveGuide.addonsTotal > 0 ? " · including extras" : ""}
                </p>
              </div>
            ) : null}

            <ErrorMessage message={stepError} />

            <div className={`border-t border-homekent-navy/10 ${embedded ? "mt-2 pt-2" : "mt-8 pt-6"}`}>
              <div className={`flex flex-col gap-2 ${embedded ? "lg:grid lg:grid-cols-2" : "gap-3 sm:flex-row-reverse sm:items-center sm:justify-start"}`}>
                <button
                  type="submit"
                  className={`${primaryButton} w-full ${embedded ? "min-h-10 px-3 py-2 text-[11px] leading-tight lg:text-xs" : "sm:w-auto"}`}
                >
                  Next: Add photos (recommended)
                </button>
                <button
                  type="button"
                  onClick={showNoPhotoEstimate}
                  className={`${secondaryButton} w-full ${embedded ? "min-h-10 px-3 py-2 text-[11px] leading-tight lg:text-xs" : "sm:w-auto"}`}
                >
                  Get instant estimate without photos
                </button>
              </div>
              {embedded ? null : (
                <p className="mt-3 text-xs leading-relaxed text-homekent-muted sm:text-right">
                  Photos give the most accurate price. Without them, we&apos;ll show a standard-condition guide price
                  straight away.
                </p>
              )}
            </div>
          </form>
        ) : null}

        {step === 1 ? (
          <section aria-labelledby="hk-step-heading">
            <StepHeading ref={headingRef} compact={embedded}>
              Add photos of your property
            </StepHeading>
            <p className="mt-2 text-sm leading-relaxed text-homekent-muted">
              Add {MIN_PHOTOS}–{MAX_PHOTOS} clear photos of the main areas — kitchen, bathroom(s), living
              room and a bedroom work best. Good light helps us give a more accurate estimate.
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <PhotoPicker
                id="hk-photo-camera"
                label="Take a photo"
                capture
                disabled={photos.length + processing >= MAX_PHOTOS || estimating}
                onFiles={addFiles}
              />
              <PhotoPicker
                id="hk-photo-gallery"
                label="Choose photos"
                disabled={photos.length + processing >= MAX_PHOTOS || estimating}
                onFiles={addFiles}
              />
            </div>

            <p className="mt-4 text-sm font-semibold text-homekent-navy" aria-live="polite">
              {photos.length} of {MAX_PHOTOS} photos added
              {processing > 0 ? ` · preparing ${processing}…` : ""}
            </p>

            {photos.length > 0 || processing > 0 ? (
              <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {photos.map((photo, index) => (
                  <li key={photo.id} className="relative aspect-square overflow-hidden rounded-lg bg-homekent-cream">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                    <img src={photo.url} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removePhoto(photo.id)}
                      disabled={estimating}
                      aria-label={`Remove photo ${index + 1}`}
                      className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full bg-homekent-navy/85 text-white shadow transition hover:bg-homekent-navy focus-visible:outline focus-visible:outline-2 focus-visible:outline-homekent-gold"
                    >
                      <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden>
                        <path fill="currentColor" d="M4.3 3.2L8 6.9l3.7-3.7 1.1 1.1L9.1 8l3.7 3.7-1.1 1.1L8 9.1l-3.7 3.7-1.1-1.1L6.9 8 3.2 4.3z" />
                      </svg>
                    </button>
                  </li>
                ))}
                {Array.from({ length: processing }, (_, index) => (
                  <li
                    key={`processing-${index}`}
                    className="flex aspect-square animate-pulse items-center justify-center rounded-lg bg-homekent-cream text-xs text-homekent-muted"
                  >
                    Preparing…
                  </li>
                ))}
              </ul>
            ) : (
              <div
                className={`mt-3 rounded-lg border-2 border-dashed border-homekent-navy/15 px-4 text-center text-sm text-homekent-muted ${
                  embedded ? "py-5" : "py-8"
                }`}
              >
                No photos yet. Your photos are only used to prepare your quote.
              </div>
            )}

            <ErrorMessage message={photoError || estimateError} />

            <div
              className={`mt-5 flex flex-col-reverse gap-2 ${
                embedded ? "" : "mt-8 gap-3 sm:flex-row sm:items-center sm:justify-between"
              }`}
            >
              <button
                type="button"
                onClick={() => goTo(0)}
                disabled={estimating}
                className={`${secondaryButton} ${embedded ? "w-full" : ""}`}
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => requestEstimate()}
                disabled={estimating || processing > 0}
                className={`${primaryButton} ${embedded ? "w-full" : ""}`}
              >
                {estimating ? (
                  <>
                    <Spinner /> Checking your photos…
                  </>
                ) : (
                  "Get my estimate"
                )}
              </button>
            </div>
            <div
              className={`rounded-xl border border-homekent-navy/10 bg-homekent-cream px-4 text-center ${
                embedded ? "mt-4 py-3" : "mt-6 py-4"
              }`}
            >
              <p className="text-sm text-homekent-muted">Prefer not to send photos?</p>
              <button
                type="button"
                onClick={showNoPhotoEstimate}
                disabled={estimating || processing > 0}
                className={`${secondaryButton} mt-3 w-full bg-white ${embedded ? "" : "sm:w-auto"}`}
              >
                Skip photos &amp; see standard guide price
              </button>
            </div>
          </section>
        ) : null}

        {step === 2 && noPhotos && instantEstimate ? (
          <section aria-labelledby="hk-step-heading">
            <StepHeading ref={headingRef} compact={embedded}>
              Your instant guide estimate
            </StepHeading>

            <div
              role="note"
              className={`mt-4 flex flex-col gap-3 rounded-xl border border-homekent-gold/50 bg-homekent-gold/10 p-4 ${
                embedded ? "" : "sm:flex-row sm:items-center sm:justify-between sm:p-5"
              }`}
            >
              <div>
                <p className="text-sm font-bold text-homekent-navy">Standard-condition guide estimate (no photos added)</p>
                <p className="mt-1 text-sm leading-relaxed text-homekent-muted">
                  This price assumes your home is in standard condition. Add a few photos and we&apos;ll tailor it
                  to your property — your selections are kept.
                </p>
              </div>
              <button
                type="button"
                onClick={addPhotosInstead}
                disabled={submitting}
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border-2 border-homekent-gold bg-white px-4 py-2 text-sm font-bold text-homekent-navy transition hover:bg-homekent-gold/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-homekent-navy disabled:opacity-60"
              >
                Add photos for a more accurate quote
              </button>
            </div>

            <div className="mt-5">
              <GuidePriceCard estimate={instantEstimate} label="Standard guide price" compact={embedded} />
            </div>

            <p className="mt-5 rounded-lg bg-homekent-cream px-4 py-3 text-xs leading-relaxed text-homekent-muted">
              <strong className="text-homekent-navy">Please note:</strong> Guide estimate for a standard-condition
              clean, as no photos were added; final price confirmed after review. This isn&apos;t a binding quote —
              we&apos;ll confirm everything with you before booking.
            </p>

            <QuoteRequestForm
              contactRef={contactRef}
              onSubmit={submitQuote}
              onBack={() => goTo(0)}
              submitting={submitting}
              submitError={submitError}
              compact={embedded}
            />
          </section>
        ) : null}

        {step === 2 && !noPhotos && result && estimate ? (
          <section aria-labelledby="hk-step-heading">
            <StepHeading ref={headingRef} compact={embedded}>
              {estimate.kind === "priced" ? "Your guide estimate" : "We'll prepare a personal quote"}
            </StepHeading>

            <EstimatePanel estimate={estimate} result={result} compact={embedded} />

            {result.source === "ai" ? (
              <SuggestedExtras
                suggested={result.assessment.suggestedAddons}
                addons={addons}
                onAdd={(id) => updateAddons(id === "linen" ? { linen: true } : { [id]: true })}
              />
            ) : null}

            <p className="mt-5 rounded-lg bg-homekent-cream px-4 py-3 text-xs leading-relaxed text-homekent-muted">
              <strong className="text-homekent-navy">Please note:</strong> Guide estimate based on submitted
              photos; final price confirmed after review. This isn&apos;t a binding quote — we&apos;ll confirm
              everything with you before booking.
            </p>

            <QuoteRequestForm
              contactRef={contactRef}
              onSubmit={submitQuote}
              onBack={() => goTo(1)}
              submitting={submitting}
              submitError={submitError}
              compact={embedded}
            />
          </section>
        ) : null}

        {step === 3 ? (
          <section aria-labelledby="hk-step-heading" className="py-4 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-homekent-gold/15 text-homekent-gold">
              <svg viewBox="0 0 16 16" className="h-7 w-7" aria-hidden>
                <path fill="currentColor" d="M6.2 11.6L3.4 8.8l-1 1 3.8 3.8 8-8-1-1-7 7z" />
              </svg>
            </span>
            <StepHeading ref={headingRef} centered>
              Thank you — we&apos;ve received your request
            </StepHeading>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-homekent-muted">
              A member of the HomeKent team will review your details and be in touch shortly to confirm your
              price and organise a date.
            </p>
            {reference ? (
              <p className="mt-4 text-xs text-homekent-muted">
                Your reference: <span className="font-mono font-semibold text-homekent-navy">{reference}</span>
              </p>
            ) : null}
            <p className="mt-6 text-sm text-homekent-muted">
              Need us sooner? Call{" "}
              <a href={`tel:${homekentTelHref()}`} className="font-semibold text-homekent-navy hover:text-homekent-gold">
                {HOMEKENT_PHONE}
              </a>{" "}
              or email{" "}
              <a href={`mailto:${HOMEKENT_EMAIL}`} className="font-semibold text-homekent-navy hover:text-homekent-gold">
                {HOMEKENT_EMAIL}
              </a>
              .
            </p>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function readContact(form: HTMLFormElement): ContactDraft {
  const data = new FormData(form);
  const text = (name: keyof ContactDraft) => {
    const value = data.get(name);
    return typeof value === "string" ? value : "";
  };
  return {
    name: text("name"),
    phone: text("phone"),
    email: text("email"),
    postcode: text("postcode"),
    preferredDate: text("preferredDate"),
    notes: text("notes"),
  };
}

function QuoteRequestForm({
  contactRef,
  onSubmit,
  onBack,
  submitting,
  submitError,
  compact,
}: {
  contactRef: { current: ContactDraft };
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onBack: () => void;
  submitting: boolean;
  submitError: string;
  compact?: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const saved = contactRef.current;

  function remember() {
    if (formRef.current) contactRef.current = readContact(formRef.current);
  }

  useEffect(() => {
    const form = formRef.current;
    return () => {
      if (form) contactRef.current = readContact(form);
    };
  }, [contactRef]);

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      onInput={remember}
      onChange={remember}
      noValidate
      className={`border-t border-homekent-navy/10 ${compact ? "mt-5 pt-4" : "mt-8 pt-6"}`}
    >
      <h3 className="font-serif text-xl font-bold text-homekent-navy">Send your quote request</h3>
      <p className="mt-1 text-sm text-homekent-muted">
        We&apos;ll review your details and get back to you to confirm the price and organise a date.
      </p>
      <div className={`mt-4 grid gap-3 ${compact ? "" : "sm:grid-cols-2 sm:gap-4"}`}>
        <Field id="hk-q-name" label="Full name">
          <input
            id="hk-q-name"
            name="name"
            type="text"
            required
            autoComplete="name"
            maxLength={120}
            defaultValue={saved.name}
            className={inputClass}
          />
        </Field>
        <Field id="hk-q-phone" label="Phone number">
          <input
            id="hk-q-phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
            inputMode="tel"
            pattern="[0-9+()\s\-]{10,}"
            title="Please enter a valid UK phone number."
            maxLength={40}
            defaultValue={saved.phone}
            className={inputClass}
          />
        </Field>
        <Field id="hk-q-email" label="Email address">
          <input
            id="hk-q-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            defaultValue={saved.email}
            className={inputClass}
          />
        </Field>
        <Field id="hk-q-postcode" label="Postcode or area">
          <input
            id="hk-q-postcode"
            name="postcode"
            type="text"
            required
            autoComplete="postal-code"
            autoCapitalize="characters"
            placeholder="e.g. CT17 or Deal"
            maxLength={80}
            defaultValue={saved.postcode}
            className={inputClass}
          />
        </Field>
        <Field id="hk-q-date" label="Preferred date">
          <input
            id="hk-q-date"
            name="preferredDate"
            type="date"
            required
            min={localToday()}
            defaultValue={saved.preferredDate}
            className={inputClass}
          />
        </Field>
        <div className={compact ? "" : "sm:col-span-2"}>
          <Field id="hk-q-notes" label="Anything else we should know?" optional>
            <textarea
              id="hk-q-notes"
              name="notes"
              rows={3}
              maxLength={2000}
              placeholder="Access, parking, pets, specific areas to focus on…"
              defaultValue={saved.notes}
              className={`${inputClass} resize-y`}
            />
          </Field>
        </div>
      </div>

      <ErrorMessage message={submitError} />

      <div className={`mt-5 flex flex-col-reverse gap-2 ${compact ? "" : "gap-3 sm:flex-row sm:items-center sm:justify-between"}`}>
        <button type="button" onClick={onBack} disabled={submitting} className={`${secondaryButton} ${compact ? "w-full" : ""}`}>
          Back
        </button>
        <button type="submit" disabled={submitting} className={`${primaryButton} ${compact ? "w-full" : ""}`}>
          {submitting ? (
            <>
              <Spinner /> Sending…
            </>
          ) : (
            "Send my quote request"
          )}
        </button>
      </div>
    </form>
  );
}

function StepIndicator({
  step,
  photosSkipped,
  compact,
}: {
  step: Step;
  photosSkipped: boolean;
  compact?: boolean;
}) {
  return (
    <ol
      className={`flex border-b border-homekent-navy/10 font-semibold ${compact ? "text-[11px]" : "text-xs sm:text-sm"}`}
      aria-label="Quote progress"
    >
      {STEPS.map((stepLabel, index) => {
        const skipped = photosSkipped && index === 1;
        const label = skipped ? "Photos skipped" : stepLabel;
        const state = index < step ? "done" : index === step ? "current" : "todo";
        return (
          <li
            key={stepLabel}
            aria-current={state === "current" ? "step" : undefined}
            className={`flex flex-1 items-center justify-center gap-1.5 px-1.5 ${compact ? "py-1" : "gap-2 px-2 py-3"} ${
              state === "current"
                ? "border-b-2 border-homekent-gold text-homekent-navy"
                : state === "done"
                  ? "text-homekent-navy/70"
                  : "text-homekent-muted/70"
            }`}
          >
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] ${
                state === "todo" ? "bg-homekent-cream text-homekent-muted" : "bg-homekent-navy text-white"
              }`}
            >
              {skipped ? "–" : state === "done" ? "✓" : index + 1}
            </span>
            <span className="truncate">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function StepHeading({
  children,
  ref,
  centered,
  compact,
}: {
  children: React.ReactNode;
  ref: React.Ref<HTMLHeadingElement>;
  centered?: boolean;
  compact?: boolean;
}) {
  return (
    <h2
      id="hk-step-heading"
      ref={ref}
      tabIndex={-1}
      className={`font-serif font-bold text-homekent-navy outline-none ${
        compact ? "text-xl" : "text-2xl sm:text-3xl"
      } ${centered ? "mt-4" : ""}`}
    >
      {children}
    </h2>
  );
}

function OptionCard(props: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  detail?: string;
  compact?: boolean;
}) {
  const id = `hk-${props.name}-${props.value}`;
  return (
    <div className="relative">
      <input
        type="radio"
        id={id}
        name={props.name}
        value={props.value}
        checked={props.checked}
        onChange={props.onChange}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        className={`flex cursor-pointer items-start rounded-xl border-2 border-homekent-navy/10 bg-white transition hover:border-homekent-gold/60 peer-checked:border-homekent-gold peer-checked:bg-homekent-gold/10 peer-focus-visible:ring-2 peer-focus-visible:ring-homekent-navy peer-focus-visible:ring-offset-2 ${
          props.compact ? "min-h-9 items-center gap-2 px-2.5 py-1" : "min-h-16 gap-3 px-4 py-3"
        }`}
      >
        <span
          aria-hidden
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
            props.compact ? "" : "mt-1"
          } ${props.checked ? "border-homekent-gold" : "border-homekent-navy/30"}`}
        >
          {props.checked ? <span className="h-2 w-2 rounded-full bg-homekent-gold" /> : null}
        </span>
        <span>
          <span className={`block font-semibold text-homekent-navy ${props.compact ? "text-[13px] leading-snug" : ""}`}>{props.title}</span>
          {props.detail ? <span className="block text-sm text-homekent-muted">{props.detail}</span> : null}
        </span>
      </label>
    </div>
  );
}

function FrequencyPill(props: {
  value: FrequencyId;
  checked: boolean;
  onChange: () => void;
  compact?: boolean;
}) {
  const id = `hk-frequency-${props.value}`;
  const badge = FREQUENCY_BADGES[props.value];
  const label = badge ? `${FREQUENCY_LABELS[props.value]} · ${badge}` : FREQUENCY_LABELS[props.value];
  return (
    <div className="relative min-w-0">
      <input
        type="radio"
        id={id}
        name="frequency"
        value={props.value}
        checked={props.checked}
        onChange={props.onChange}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        aria-label={label}
        className={`flex h-full min-w-0 cursor-pointer flex-col items-center justify-center rounded-full border-2 text-center transition hover:border-homekent-gold/60 peer-checked:border-homekent-gold peer-checked:bg-homekent-gold/10 peer-focus-visible:ring-2 peer-focus-visible:ring-homekent-navy peer-focus-visible:ring-offset-2 ${
          props.checked ? "border-homekent-gold bg-homekent-gold/10" : "border-homekent-navy/10 bg-white"
        } ${props.compact ? "min-h-9 px-1.5 py-1" : "min-h-12 px-2 py-2"}`}
      >
        <span className={`font-semibold text-homekent-navy ${props.compact ? "text-[11px] leading-tight" : "text-sm"}`}>
          {FREQUENCY_LABELS[props.value]}
        </span>
        {badge ? (
          <span className={`font-bold text-homekent-gold ${props.compact ? "text-[10px] leading-tight" : "text-xs"}`}>
            {badge}
          </span>
        ) : (
          <span className={`text-homekent-muted ${props.compact ? "text-[10px] leading-tight" : "text-xs"}`}>
            Standard price
          </span>
        )}
      </label>
    </div>
  );
}

function AddonCheckbox(props: {
  id: string;
  label: string;
  price: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  bare?: boolean;
  compact?: boolean;
}) {
  return (
    <label
      htmlFor={`hk-addon-${props.id}`}
      className={`flex cursor-pointer items-center gap-3 ${
        props.compact ? "min-h-9 px-2.5 py-1.5" : "min-h-12 px-4 py-3"
      } ${props.bare ? "" : "rounded-lg border border-homekent-navy/10"}`}
    >
      <input
        id={`hk-addon-${props.id}`}
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked)}
        className="h-5 w-5 shrink-0 accent-homekent-gold"
      />
      <span className="flex-1 text-sm font-medium text-homekent-navy">{props.label}</span>
      <span className="text-sm font-semibold text-homekent-gold">{props.price}</span>
    </label>
  );
}

function PhotoPicker(props: {
  id: string;
  label: string;
  capture?: boolean;
  disabled: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  return (
    <div>
      <input
        id={props.id}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*"
        multiple={!props.capture}
        capture={props.capture ? "environment" : undefined}
        disabled={props.disabled}
        onChange={(event) => {
          props.onFiles(event.target.files);
          event.target.value = "";
        }}
        className="peer sr-only"
      />
      <label
        htmlFor={props.id}
        aria-disabled={props.disabled}
        className="flex min-h-14 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-homekent-navy/15 bg-homekent-cream px-3 py-4 text-center text-sm font-semibold text-homekent-navy transition hover:border-homekent-gold peer-focus-visible:ring-2 peer-focus-visible:ring-homekent-navy peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-homekent-gold" aria-hidden>
          {props.capture ? (
            <path
              fill="currentColor"
              d="M9 3L7.2 5H4a2 2 0 00-2 2v11a2 2 0 002 2h16a2 2 0 002-2V7a2 2 0 00-2-2h-3.2L15 3H9zm3 5a4.5 4.5 0 110 9 4.5 4.5 0 010-9zm0 2a2.5 2.5 0 100 5 2.5 2.5 0 000-5z"
            />
          ) : (
            <path
              fill="currentColor"
              d="M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zm0 12l4.5-5 3.5 4 2.5-3L20 16V6H4v10zm11-7.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3z"
            />
          )}
        </svg>
        {props.label}
      </label>
    </div>
  );
}

function EstimatePanel({
  estimate,
  result,
  compact,
}: {
  estimate: Estimate;
  result: EstimateResult;
  compact?: boolean;
}) {
  const notice = sourceNotice(result.source);
  const { assessment } = result;

  return (
    <div className="mt-5 space-y-5">
      {estimate.kind === "priced" ? (
        <GuidePriceCard estimate={estimate} label="Guide price" compact={compact} />
      ) : (
        <div className="rounded-xl border-2 border-homekent-gold/50 bg-homekent-gold/10 p-5 sm:p-6">
          <p className="font-semibold text-homekent-navy">An individual quote is needed for this job</p>
          <p className="mt-2 text-sm leading-relaxed text-homekent-muted">{estimate.reason}</p>
          <p className="mt-2 text-sm leading-relaxed text-homekent-muted">
            Send us your details below and a member of our team will review your photos and come back to you
            with a fixed price — usually the same working day.
          </p>
        </div>
      )}

      {notice ? (
        <p className="rounded-lg border border-homekent-navy/10 bg-homekent-cream px-4 py-3 text-sm text-homekent-muted" role="note">
          {notice}
        </p>
      ) : null}

      {result.source === "ai" ? (
        <div className="rounded-xl border border-homekent-navy/10 p-5">
          <h3 className="text-sm font-bold text-homekent-navy">What we noticed in your photos</h3>
          <p className="mt-2 text-sm leading-relaxed text-homekent-muted">{assessment.summary}</p>
          <p className="mt-3 text-xs text-homekent-muted">
            Condition: <span className="font-semibold text-homekent-navy">{CONDITION_LABELS[assessment.conditionLevel]}</span>
            {" · "}
            {result.photoCount} {result.photoCount === 1 ? "photo" : "photos"} reviewed
          </p>
          {assessment.roomsDetected.length ? (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Rooms seen">
              {assessment.roomsDetected.map((room) => (
                <li key={room} className="rounded-full bg-homekent-cream px-3 py-1 text-xs font-medium capitalize text-homekent-navy">
                  {room}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function GuidePriceCard({
  estimate,
  label,
  compact,
}: {
  estimate: PricedEstimate;
  label: string;
  compact?: boolean;
}) {
  return (
    <div className={`rounded-xl bg-homekent-navy text-white ${compact ? "p-4" : "p-5 sm:p-6"}`}>
      <p className="text-xs font-bold uppercase tracking-wider text-homekent-gold">{label}</p>
      <p className={`mt-1 font-serif font-bold ${compact ? "text-3xl" : "text-4xl sm:text-5xl"}`}>
        {formatGbp(estimate.min)} – {formatGbp(estimate.max)}
      </p>
      <p className="mt-2 text-sm text-white/80">
        Estimated time: about {formatHours(estimate.hours)} of cleaning
        {isRecurringFrequency(estimate.frequency)
          ? ` · ${FREQUENCY_LABELS[estimate.frequency].toLowerCase()}, per visit`
          : ""}
      </p>
      <dl className="mt-5 space-y-2 border-t border-white/15 pt-4 text-sm">
        {estimate.breakdown.map((line) => (
          <div key={line.label} className="flex justify-between gap-4">
            <dt className="text-white/80">{line.label}</dt>
            <dd className="shrink-0 font-semibold">{formatGbp(line.amount)}</dd>
          </div>
        ))}
        {estimate.conditionLevel === 1 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-white/80">{CONDITION_LABELS[1]} condition (×1.0)</dt>
            <dd className="shrink-0 font-semibold">{formatGbp(0)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 border-t border-white/15 pt-2">
          <dt className="font-semibold">Guide total</dt>
          <dd className="shrink-0 font-bold text-homekent-gold">{formatGbp(estimate.midpoint)}</dd>
        </div>
      </dl>
    </div>
  );
}

function SuggestedExtras({
  suggested,
  addons,
  onAdd,
}: {
  suggested: VisionAssessment["suggestedAddons"];
  addons: Addons;
  onAdd: (id: VisionAssessment["suggestedAddons"][number]) => void;
}) {
  const pending = suggested.filter((id) => !addons[id]);
  if (pending.length === 0) return null;
  const prices = { oven: ADDON_PRICES.oven, fridge: ADDON_PRICES.fridge, linen: ADDON_PRICES.linenPerBed };
  return (
    <div className="mt-5 rounded-xl border border-homekent-gold/40 p-5">
      <h3 className="text-sm font-bold text-homekent-navy">You might also like</h3>
      <p className="mt-1 text-xs text-homekent-muted">Based on your photos — add only if you&apos;d like them.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {pending.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => onAdd(id)}
            className="min-h-11 rounded-full border border-homekent-gold px-4 py-2 text-sm font-semibold text-homekent-navy transition hover:bg-homekent-gold/15"
          >
            + {ADDON_LABELS[id]} ({formatGbp(prices[id])}
            {id === "linen" ? "/bed" : ""})
          </button>
        ))}
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  optional,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-homekent-navy">
        {label}{" "}
        {optional ? (
          <span className="font-normal text-homekent-muted">(optional)</span>
        ) : (
          <span className="text-homekent-gold" aria-hidden>
            *
          </span>
        )}
      </label>
      {children}
    </div>
  );
}

function ErrorMessage({ message }: { message: string }) {
  return (
    <p role="alert" className={message ? "mt-5 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" : "sr-only"}>
      {message}
    </p>
  );
}

function Spinner() {
  return (
    <svg className="mr-2 h-4 w-4 animate-spin" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" fill="none" opacity="0.25" />
      <path d="M22 12a10 10 0 00-10-10" stroke="currentColor" strokeWidth="3" fill="none" />
    </svg>
  );
}
