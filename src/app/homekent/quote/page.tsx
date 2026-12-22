import { HomeKentQuoteWizard } from "@/components/homekent/HomeKentQuoteWizard";
import {
  HOMEKENT_AREAS,
  HOMEKENT_EMAIL,
  HOMEKENT_NAME,
  HOMEKENT_PHONE,
  HOMEKENT_SITE_URL,
  homekentTelHref,
} from "@/lib/homekent/brand";
import { parseQuoteSearchParams, type QuoteSearchParams } from "@/lib/homekent/quote-entry";
import { homekentCanonicalUrl } from "@/lib/homekent/site";
import type { Metadata } from "next";

const TITLE = `Instant Cleaning Quote — With or Without Photos | ${HOMEKENT_NAME}`;
const DESCRIPTION =
  "Get an instant guide price for regular, deep, Airbnb, end of tenancy or holiday home cleaning in Dover, Deal and East Kent — add photos for a tailored estimate, or see a standard price straight away.";

export async function generateMetadata(): Promise<Metadata> {
  const canonical = await homekentCanonicalUrl("/quote");
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical },
    openGraph: {
      title: TITLE,
      description: DESCRIPTION,
      url: canonical,
      siteName: HOMEKENT_NAME,
      locale: "en_GB",
      type: "website",
    },
  };
}

const HOW_IT_WORKS = [
  { title: "Tell us about your clean", text: "Choose a service, your property size and any extras." },
  { title: "Add photos (optional)", text: "Snap 2–8 photos of the main rooms for a tailored price — or skip them." },
  { title: "See your guide price", text: "Get an instant estimate, then send it to us to confirm." },
] as const;

type Props = { searchParams: Promise<QuoteSearchParams> };

export default async function HomeKentQuotePage({ searchParams }: Props) {
  const entry = parseQuoteSearchParams(await searchParams);

  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: HOMEKENT_NAME, item: HOMEKENT_SITE_URL },
      { "@type": "ListItem", position: 2, name: "Instant quote", item: new URL("/quote", HOMEKENT_SITE_URL).toString() },
    ],
  };

  return (
    <section className="py-8 sm:py-14">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }} />
      <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 lg:grid-cols-[1fr_20rem] lg:gap-12">
        <div className="lg:col-start-1">
          <h1 className="font-serif text-3xl font-bold leading-tight text-homekent-navy sm:text-4xl">
            Get an instant cleaning estimate
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-homekent-muted">
            See a guide price in seconds — add a few photos for a tailored estimate, or skip them for a
            standard price straight away. No obligation, and a real person always confirms the final price.
          </p>
          <div className="mt-6">
            <HomeKentQuoteWizard
              key={`${entry.service ?? ""}:${entry.size ?? ""}:${entry.frequency ?? ""}:${entry.mode}`}
              initialService={entry.service}
              initialSize={entry.size}
              initialFrequency={entry.frequency}
              initialMode={entry.mode}
            />
          </div>
        </div>

        <aside className="space-y-6 lg:col-start-2 lg:row-start-1 lg:mt-24">
          <div className="rounded-xl border border-homekent-navy/8 bg-white p-6 shadow-sm">
            <h2 className="font-serif text-lg font-bold text-homekent-navy">How it works</h2>
            <ol className="mt-4 space-y-4">
              {HOW_IT_WORKS.map((item, index) => (
                <li key={item.title} className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-homekent-gold/20 text-sm font-bold text-homekent-navy">
                    {index + 1}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-homekent-navy">{item.title}</span>
                    <span className="block text-sm text-homekent-muted">{item.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
          <div className="rounded-xl bg-homekent-navy p-6 text-white">
            <h2 className="font-serif text-lg font-bold">Rather talk to us?</h2>
            <p className="mt-2 text-sm text-white/75">We cover {HOMEKENT_AREAS}.</p>
            <a
              href={`tel:${homekentTelHref()}`}
              className="mt-4 block text-lg font-bold text-homekent-gold hover:underline"
            >
              {HOMEKENT_PHONE}
            </a>
            <a href={`mailto:${HOMEKENT_EMAIL}`} className="mt-1 block text-sm text-white/85 hover:text-homekent-gold">
              {HOMEKENT_EMAIL}
            </a>
          </div>
        </aside>
      </div>
    </section>
  );
}
