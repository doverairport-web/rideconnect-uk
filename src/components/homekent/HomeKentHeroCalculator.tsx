"use client";

import {
  AIRBNB_SIZE_IDS,
  formatGbp,
  formatHours,
  SERVICE_IDS,
  SIZE_LABELS,
  standardEstimate,
  STANDARD_SIZE_IDS,
  type AirbnbSizeId,
  type ServiceId,
  type StandardSizeId,
} from "@/lib/homekent/pricing";
import { quoteEntryHref } from "@/lib/homekent/quote-entry";
import Link from "next/link";
import { useState } from "react";

const HERO_SERVICE_LABELS: Record<ServiceId, string> = {
  regular: "Regular cleaning",
  deep: "Deep cleaning",
  airbnb: "Airbnb changeover",
  eot: "End of tenancy",
  holiday: "Holiday home",
};

export function HomeKentHeroCalculator({ quotePath, id }: { quotePath: string; id?: string }) {
  const [service, setService] = useState<ServiceId>("regular");
  const [standardSize, setStandardSize] = useState<StandardSizeId>("small");
  const [airbnbSize, setAirbnbSize] = useState<AirbnbSizeId>("1b1ba");

  const isAirbnb = service === "airbnb";
  const size = isAirbnb ? airbnbSize : standardSize;
  const sizes = isAirbnb ? AIRBNB_SIZE_IDS : STANDARD_SIZE_IDS;
  const estimate = standardEstimate(service, size);

  return (
    <div
      id={id}
      className="scroll-mt-40 rounded-2xl bg-homekent-navy p-4 text-white shadow-2xl ring-1 ring-homekent-gold/40 sm:p-6"
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-homekent-gold">
        Instant price calculator
      </p>
      <h2 className="mt-1 font-serif text-xl font-bold leading-snug sm:text-2xl">
        What would you like cleaned?
      </h2>

      <fieldset className="mt-3">
        <legend className="text-xs font-semibold text-white/75">Service</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
          {SERVICE_IDS.map((value) => (
            <Choice
              key={value}
              name="hk-hero-service"
              value={value}
              label={HERO_SERVICE_LABELS[value]}
              checked={service === value}
              onChange={() => setService(value)}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-3">
        <legend className="text-xs font-semibold text-white/75">Property size</legend>
        <div className={`mt-1.5 grid gap-2 ${isAirbnb ? "grid-cols-2" : "grid-cols-3"}`}>
          {sizes.map((value) => (
            <Choice
              key={value}
              name="hk-hero-size"
              value={value}
              label={SIZE_LABELS[value]}
              checked={size === value}
              onChange={() =>
                isAirbnb ? setAirbnbSize(value as AirbnbSizeId) : setStandardSize(value as StandardSizeId)
              }
              compact
            />
          ))}
        </div>
      </fieldset>

      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2.5" aria-live="polite">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">Standard guide price</p>
        <p className="font-serif text-3xl font-bold text-homekent-gold sm:text-4xl">
          {formatGbp(estimate.min)} – {formatGbp(estimate.max)}
        </p>
        <p className="text-xs text-white/70">
          About {formatHours(estimate.hours)} · standard condition · before extras
        </p>
      </div>

      <div className="mt-3 grid gap-2">
        <Link
          href={quoteEntryHref(quotePath, { service, size, mode: "photos" })}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-homekent-gold px-5 py-3 text-sm font-bold uppercase tracking-wide text-homekent-navy shadow-md transition hover:bg-homekent-gold-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <CameraIcon />
          Add photos for exact quote
        </Link>
        <Link
          href={quoteEntryHref(quotePath, { service, size, mode: "no-photos" })}
          className="inline-flex min-h-12 items-center justify-center rounded-lg border-2 border-white/60 px-5 py-3 text-sm font-bold uppercase tracking-wide text-white transition hover:border-homekent-gold hover:text-homekent-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-homekent-gold"
        >
          Instant estimate without photos
        </Link>
      </div>
      <p className="mt-2.5 text-center text-[11px] text-white/65">
        No obligation · Every price confirmed by a real person
      </p>
    </div>
  );
}

function Choice(props: {
  name: string;
  value: string;
  label: string;
  checked: boolean;
  onChange: () => void;
  compact?: boolean;
}) {
  const inputId = `${props.name}-${props.value}`;
  return (
    <div className="relative">
      <input
        type="radio"
        id={inputId}
        name={props.name}
        value={props.value}
        checked={props.checked}
        onChange={props.onChange}
        className="peer sr-only"
      />
      <label
        htmlFor={inputId}
        className={`flex h-full cursor-pointer items-center justify-center rounded-lg border px-2 text-center font-semibold leading-tight transition peer-focus-visible:ring-2 peer-focus-visible:ring-homekent-gold peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-homekent-navy ${
          props.compact ? "min-h-10 py-1 text-xs" : "min-h-10 py-1.5 text-[13px] sm:text-sm"
        } ${
          props.checked
            ? "border-homekent-gold bg-homekent-gold text-homekent-navy"
            : "border-white/20 bg-white/[0.04] text-white hover:border-homekent-gold/70"
        }`}
      >
        {props.label}
      </label>
    </div>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
      <path
        fill="currentColor"
        d="M9 3L7.2 5H4a2 2 0 00-2 2v11a2 2 0 002 2h16a2 2 0 002-2V7a2 2 0 00-2-2h-3.2L15 3H9zm3 5a4.5 4.5 0 110 9 4.5 4.5 0 010-9zm0 2a2.5 2.5 0 100 5 2.5 2.5 0 000-5z"
      />
    </svg>
  );
}
