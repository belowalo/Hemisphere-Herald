import type { Metadata } from "next";
import Link from "next/link";
import { ReaderPage, ReaderTitle } from "@/components/reader-page";
import { scoringWeights } from "@/lib/scoring";

export const metadata: Metadata = {
  title: "Coverage methodology | Hemisphere Herald",
  description: "How the news index groups reporting and calculates the coverage signal.",
  alternates: { canonical: "/methodology" },
};

const methodologyRows = [
  ["Estimated reporting origins", scoringWeights.corroboration, "A shared article URL or matching substantial excerpt can count multiple publishers as one reporting origin."],
  ["Sustained reporting momentum", scoringWeights.reportingMomentum, "Additional reporting origins add to the score over time, with a discount for bursts shorter than two hours."],
  ["Freshness", scoringWeights.freshness, "Recent published reports contribute to freshness, which declines over a seven-day window."],
  ["Countries mentioned", scoringWeights.geographicReach, "The country component counts names and recognized aliases in the story headline."],
] as const;

export default function MethodologyPage() {
  return (
    <ReaderPage>
      <ReaderTitle>Coverage methodology</ReaderTitle>
      <p className="mt-5 max-w-prose text-base leading-7 text-[var(--muted)]">
        The feed groups related headlines into stories and assigns a coverage signal from 0 to 100.
        The signal describes the available reporting. It cannot establish human impact, severity, or whether a claim is true.
      </p>
      <section aria-label="Signal components" className="mt-8 divide-y divide-[var(--line)] rounded-lg border border-[var(--line)] bg-[var(--panel)]">
        {methodologyRows.map(([label, weight, description]) => (
          <article key={label} className="p-4 sm:p-5">
            <h2 className="text-base font-semibold">{label} <span className="text-[var(--accent)]">{weight * 100}%</span></h2>
            <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{description}</p>
          </article>
        ))}
      </section>
      <section className="mt-8 max-w-prose text-sm leading-7 text-[var(--muted)]">
        <h2 className="text-xl font-semibold text-white">Limits and use</h2>
        <p className="mt-2">Different occurrences can use similar language. Headline clustering and country references can be wrong, and publication metadata can make shared reporting difficult to identify. Read and compare publisher reports before relying on the signal.</p>
        <p className="mt-2">Story links point to a publisher report in the recent index. A link can expire after its reporting leaves the live feed.</p>
        <Link href="/corrections" prefetch={false} className="mt-4 inline-flex min-h-11 items-center text-[var(--accent)] underline">Prepare a correction</Link>
      </section>
    </ReaderPage>
  );
}
