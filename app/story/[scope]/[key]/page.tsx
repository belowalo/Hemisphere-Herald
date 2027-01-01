import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReaderPage, ReaderTime, ReaderTitle } from "@/components/reader-page";
import { getReaderStory } from "@/lib/reader-data";
import { publisherArticleUrl, storyHref } from "@/lib/story-links";

type StoryPageProps = { params: Promise<{ scope: string; key: string }> };

const scoreLabels = {
  corroboration: "Estimated reporting origins",
  reportingMomentum: "Reporting momentum",
  freshness: "Freshness",
  geographicReach: "Countries mentioned",
} as const;

export async function generateMetadata({ params }: StoryPageProps): Promise<Metadata> {
  const { scope, key } = await params;
  const data = await getReaderStory(scope, key);
  if (data.state !== "ready") {
    return { title: "Story unavailable | Hemisphere Herald", robots: { index: false, follow: true } };
  }
  const { event } = data.story;
  const title = `${event.headline} | Hemisphere Herald`;
  const description = event.summary || "Read the reported timeline, sources, and coverage signal.";
  const url = `/story/${encodeURIComponent(scope)}/${key}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, type: "article", url, images: ["/og-globe.png"] },
    twitter: { card: "summary_large_image", title, description, images: ["/og-globe.png"] },
  };
}

export default async function StoryPage({ params }: StoryPageProps) {
  const { scope, key } = await params;
  const data = await getReaderStory(scope, key);
  if (data.state === "unavailable") {
    return (
      <ReaderPage>
        <ReaderTitle>Story temporarily unavailable</ReaderTitle>
        <p className="mt-4 max-w-prose text-[var(--muted)]">The live index could not be reached. Try opening this story again in a moment.</p>
        <a className="mt-5 inline-flex min-h-11 items-center text-[var(--accent)] underline" href={`/story/${encodeURIComponent(scope)}/${key}`}>Try again</a>
      </ReaderPage>
    );
  }
  if (data.state !== "ready") return notFound();

  const { event, countryName, related } = data.story;
  const sources = event.articles.flatMap((article) => {
    const url = publisherArticleUrl(article.originalUrl);
    return url ? [{ ...article, href: url.href }] : [];
  });
  const timeline = [...sources].sort((left, right) =>
    Date.parse(left.publishedAt) - Date.parse(right.publishedAt));
  const relatedLinks = related.flatMap((item) => {
    const href = storyHref(item, countryName ?? undefined);
    return href ? [{ ...item, href }] : [];
  });
  const countryHref = countryName ? `/?country=${encodeURIComponent(countryName)}` : "/";

  return (
    <ReaderPage>
      <article>
        <header>
          <Link href={countryHref} prefetch={false} className="inline-flex min-h-9 items-center text-sm text-[var(--accent)] underline underline-offset-4">
            {countryName ? `Back to ${countryName} on the map` : "Back to the map"}
          </Link>
          <p className="mb-2 mt-3 font-mono text-xs uppercase tracking-[0.14em] text-[var(--muted)]">{event.category} · {event.geographicScope}</p>
          <ReaderTitle>{event.headline}</ReaderTitle>
      {data.archived ? <p className="mt-3 text-sm text-[var(--muted)]">Archived report. Sources reflect the retained publication record.</p> : null}
          {event.summary ? <p className="mt-5 max-w-prose text-base leading-7 text-[var(--muted)]">{event.summary}</p> : null}
          {event.originalHeadline && event.originalHeadline !== event.headline ? (
            <p className="mt-3 text-sm leading-6 text-[var(--muted)]">Original headline{event.originalLanguage ? ` (${event.originalLanguage})` : ""}. {event.originalHeadline}</p>
          ) : null}
          <p className="mt-4 text-sm text-[var(--muted)]">Latest report <ReaderTime value={event.lastUpdatedAt} /></p>
          {data.cached && (
            <p className="mt-3 text-sm text-[#ffb1b8]">Showing the most recent available copy while the live index reconnects.</p>
          )}
        </header>
        <section aria-labelledby="story-sources" className="mt-8">
          <h2 id="story-sources" className="text-xl font-semibold">Sources</h2>
          {sources.length ? (
            <ul className="mt-3 divide-y divide-[var(--line)] rounded-lg border border-[var(--line)] bg-[var(--panel)]">
              {sources.map((source) => (
                <li key={source.id} className="px-4 py-3">
                  <a href={source.href} rel="noreferrer" className="block break-words text-sm font-semibold text-[var(--accent)] underline underline-offset-4">
                    {source.headline}
                  </a>
                  <p className="mt-1 text-sm text-[var(--muted)]">{source.source.publisherName} · <ReaderTime value={source.publishedAt} /></p>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-[var(--muted)]">Publisher links are currently unavailable for this story.</p>}
        </section>
        {timeline.length > 1 ? (
          <section aria-labelledby="story-timeline" className="mt-8">
            <h2 id="story-timeline" className="text-xl font-semibold">Reporting timeline</h2>
            <ol className="mt-3 space-y-2 border-l border-[var(--line)] pl-5 text-sm leading-6 text-[var(--muted)]">
              {timeline.map((source) => <li key={source.id}><ReaderTime value={source.publishedAt} /> · {source.source.publisherName}</li>)}
            </ol>
          </section>
        ) : null}
        <section aria-labelledby="story-signal" className="mt-8 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-5">
          <h2 id="story-signal" className="text-xl font-semibold">Coverage signal</h2>
          <p className="mt-2 text-lg text-[var(--accent)]">{event.importanceScore}/100 · {event.importanceLabel}</p>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">This score summarizes the available reporting. It cannot establish the severity of the event or the accuracy of a claim.</p>
          <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 text-sm">
            {Object.entries(scoreLabels).map(([component, label]) => (
              <div key={component}>
                <dt className="text-[var(--muted)]">{label}</dt>
                <dd className="mt-1 tabular-nums">{event.scoringComponents[component as keyof typeof scoreLabels].toFixed(1)} points</dd>
              </div>
            ))}
          </dl>
          <Link href="/methodology" prefetch={false} className="mt-4 inline-flex min-h-9 items-center text-sm text-[var(--accent)] underline">Read the methodology</Link>
        </section>
      </article>
      {relatedLinks.length ? (
        <section aria-labelledby="story-related" className="mt-8">
          <h2 id="story-related" className="text-xl font-semibold">More in {event.category.toLowerCase()}</h2>
          <ul className="mt-3 space-y-3">
            {relatedLinks.map((item) => <li key={item.id}><Link href={item.href} prefetch={false} className="text-sm text-[var(--accent)] underline underline-offset-4">{item.headline}</Link></li>)}
          </ul>
        </section>
      ) : null}
      <footer className="mt-8 border-t border-[var(--line)] pt-4">
      </footer>
    </ReaderPage>
  );
}
