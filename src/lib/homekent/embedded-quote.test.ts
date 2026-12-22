import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { standardEstimate } from "./pricing";

const root = path.resolve(__dirname, "../..");

function readSrc(relative: string) {
  return readFileSync(path.join(root, relative), "utf8");
}

describe("homepage hero quote wizard", () => {
  const hero = readSrc("components/homekent/HomeKentHero.tsx");
  const wizard = readSrc("components/homekent/HomeKentQuoteWizard.tsx");
  const quotePage = readSrc("app/homekent/quote/page.tsx");
  const homePage = readSrc("app/homekent/page.tsx");

  it("embeds the shared wizard in the homepage hero instead of a teaser card", () => {
    expect(homePage).toContain("HomeKentHero");
    expect(hero).toContain('import { HomeKentQuoteWizard } from "@/components/homekent/HomeKentQuoteWizard"');
    expect(hero).toContain('<HomeKentQuoteWizard variant="embedded" id="quote" />');
    expect(hero).not.toContain("HomeKentHeroCalculator");
    expect(hero).not.toContain('href={quote}');
  });

  it("keeps the standalone /quote page on the full-page wizard with search-param prefills", () => {
    expect(quotePage).toContain("parseQuoteSearchParams");
    expect(quotePage).toContain("<HomeKentQuoteWizard");
    expect(quotePage).toContain("initialService={entry.service}");
    expect(quotePage).toContain("initialSize={entry.size}");
    expect(quotePage).toContain("initialMode={entry.mode}");
    expect(quotePage).toContain("initialFrequency={entry.frequency}");
    expect(quotePage).not.toContain('variant="embedded"');
  });

  it("reuses one wizard for both layouts, including the full three-step flow", () => {
    expect(wizard).toContain('variant?: "page" | "embedded"');
    expect(wizard).toContain('const embedded = variant === "embedded"');
    expect(wizard).toContain("Next: Add photos (recommended)");
    expect(wizard).toContain("Get instant estimate without photos");
    expect(wizard).toContain("Skip photos &amp; see standard guide price");
    expect(wizard).toContain("Add photos for a more accurate quote");
    expect(wizard).toContain("Send my quote request");
    expect(wizard).toContain("Thank you — we&apos;ve received your request");
    expect(wizard).toContain('fetch("/api/homekent/quote"');
    expect(wizard).toContain("standardEstimate");
  });

  it("shows cleaning frequency pills for regular cleaning on both wizard layouts", () => {
    expect(wizard).toContain("Cleaning frequency");
    expect(wizard).toContain("FREQUENCY_IDS.map");
    expect(wizard).toContain("FREQUENCY_BADGES");
    expect(wizard).toContain("FREQUENCY_LABELS");
    expect(wizard).not.toContain("Bi-weekly");
    expect(wizard).not.toContain("Biweekly");
    expect(wizard).toContain('service === "regular"');
    expect(wizard).toContain("DEFAULT_FREQUENCY");
    expect(wizard).toContain("per visit");
    expect(wizard).toContain('body.set("frequency", frequency)');
    expect(wizard).toContain('frequency: service === "regular" ? frequency : undefined');
  });

  it("shows a live standard guide price on the embedded homepage step only", () => {
    expect(wizard).toContain("{embedded && liveGuide ? (");
    expect(wizard).toContain('initialService ?? (embedded ? "regular" : null)');
    expect(wizard).toContain('embedded && !initialService ? "small" : null');
    const regular = standardEstimate("regular", "small");
    expect([regular.min, regular.max, regular.hours]).toEqual([60, 75, 3]);
    const weekly = standardEstimate("regular", "small", undefined, "weekly");
    expect([weekly.min, weekly.max, weekly.midpoint]).toEqual([50, 60, 56.1]);
  });

  it("keeps contact details in a ref so photo and no-photo steps can restore them", () => {
    expect(wizard).toContain("const contactRef = useRef<ContactDraft>(EMPTY_CONTACT)");
    expect(wizard).toContain("defaultValue={saved.name}");
    expect(wizard).toContain("defaultValue={saved.preferredDate}");
    expect(wizard).toContain("contactRef={contactRef}");
  });

  it("brings the embedded wizard back into view when the step changes", () => {
    expect(wizard).toContain("root.scrollIntoView({ behavior: \"smooth\", block: \"start\" })");
    expect(wizard).toContain("if (!embedded || !headingInView)");
    expect(wizard).not.toContain("if (!embedded) rootRef.current?.scrollIntoView");
  });
});
