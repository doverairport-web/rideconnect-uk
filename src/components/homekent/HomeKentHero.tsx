import { HomeKentHeroCalculator } from "@/components/homekent/HomeKentHeroCalculator";
import {
  HOMEKENT_EMAIL,
  HOMEKENT_PHONE,
  HOMEKENT_SEO_LINE,
  homekentTelHref,
} from "@/lib/homekent/brand";
import { hkPath } from "@/lib/homekent/paths";
import Image from "next/image";

const TRUST_BADGES = [
  "Fully Insured",
  "DBS Checked",
  "5★ Rated Service",
] as const;

export async function HomeKentHero() {
  const quote = await hkPath("/quote");
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0">
        <Image
          src="https://images.unsplash.com/photo-1600607687644-c7171b42498f?auto=format&fit=crop&w=1920&q=80"
          alt="Bright, premium living space with coastal light"
          fill
          priority
          className="object-cover"
          sizes="100vw"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-white/97 via-white/90 to-white/60" />
      </div>

      <div className="relative mx-auto grid max-w-6xl gap-x-12 gap-y-5 px-4 py-5 sm:px-6 sm:py-12 lg:grid-cols-[1fr_26rem] lg:items-center lg:py-10">
        <div className="lg:col-start-1 lg:row-start-1 lg:self-end">
          <p className="hidden text-xs font-bold uppercase tracking-[0.18em] text-homekent-gold sm:block">
            Instant cleaning prices · Dover &amp; East Kent
          </p>
          <h1 className="font-serif text-[1.75rem] font-bold leading-tight text-homekent-navy sm:mt-3 sm:text-5xl">
            Cleaning Services in Dover &amp; East Kent
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-homekent-muted sm:mt-5 sm:text-base">
            <span className="font-semibold text-homekent-navy">
              Get an instant guide price in seconds — with or without photos.
            </span>{" "}
            No obligation, and every price is confirmed by a real person.
          </p>
        </div>

        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <HomeKentHeroCalculator quotePath={quote} id="quote" />
        </div>

        <div className="lg:col-start-1 lg:row-start-2 lg:self-start">
          <p className="hidden max-w-lg text-sm leading-relaxed text-homekent-muted lg:block">
            {HOMEKENT_SEO_LINE} Reliable, detail-focused and fully insured.
          </p>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-homekent-navy/80 lg:mt-6">
            {TRUST_BADGES.map((badge) => (
              <li key={badge} className="flex items-center gap-2">
                <CheckIcon />
                {badge}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <a
              href={`tel:${homekentTelHref()}`}
              className="rounded border-2 border-homekent-navy px-6 py-2.5 text-sm font-bold uppercase tracking-wide text-homekent-navy transition hover:bg-homekent-navy hover:text-white"
            >
              Call Now
            </a>
            <p className="text-sm text-homekent-muted">
              <a
                href={`tel:${homekentTelHref()}`}
                className="font-semibold text-homekent-navy hover:text-homekent-gold"
              >
                {HOMEKENT_PHONE}
              </a>{" "}
              ·{" "}
              <a
                href={`mailto:${HOMEKENT_EMAIL}`}
                className="font-semibold text-homekent-navy hover:text-homekent-gold"
              >
                {HOMEKENT_EMAIL}
              </a>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-4 w-4 text-homekent-gold"
      aria-hidden
    >
      <path
        fill="currentColor"
        d="M6.2 11.6L3.4 8.8l-1 1 3.8 3.8 8-8-1-1-7 7z"
      />
    </svg>
  );
}
