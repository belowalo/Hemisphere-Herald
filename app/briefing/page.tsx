import type { Metadata } from "next";
import Link from "next/link";
import { ReaderPage, ReaderTime, ReaderTitle } from "@/components/reader-page";
import { getReaderSnapshot } from "@/lib/reader-data";
import { publisherArticleUrl, storyHref } from "@/lib/story-links";
import { buildLiveWorldView } from "@/lib/world-snapshot";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Daily briefing | Hemisphere Herald",
  description: "A daily overview of the latest attributed reporting in the Hemisphere Herald world index.",
  alternates: { canonical: "/briefing" },
  openGraph: {
    title: "Daily briefing | Hemisphere Herald",
    description: "Latest reporting from the Hemisphere Herald world index.",
    type: "website",
    url: "/briefing",
    images: ["/og-globe.png"],
  },
};

async function getBriefing() {
  try {
    const snapshot = await getReaderSnapshot();
    const { feed } = snapshot;
    const directory = feed.countries.map((entry) => ({
      name: entry.countryName,
      mapId: entry.countryName,
      events: [],
    }));
    const world = buildLiveWorldView(feed.global, [], directory, feed.generatedAt);
    const snapshotDate = new Date(feed.generatedAt);
    const startOfDay = Date.UTC(snapshotDate.getUTCFullYear(), snapshotDate.getUTCMonth(), snapshotDate.getUTCDate());
    const stories = [...world.globalFeed.events]
      .filter((event) => Date.parse(event.lastUpdatedAt) >= startOfDay)
      .sort((left, right) => Date.parse(right.lastUpdatedAt) - Date.parse(left.lastUpdatedAt))
      .slice(0, 12);
    return { snapshot, stories, startOfDay };
  } catch {
    return null;
  }
}

export default async function BriefingPage() {
  const briefing = await getBriefing();
  return (
    <ReaderPage>
      <ReaderTitle>Daily briefing</ReaderTitle>
      <p className="mt-4 max-w-prose text-base leading-7 text-[var(--muted)]">Recent reporting from the global index, ordered by the latest publisher update. This briefing is generated from current feed metadata.</p>
      {!briefing ? (
        <div className="mt-8">
          <p role="status" className="text-sm text-[var(--muted)]">The global index is temporarily unavailable.</p>
          <a href="/briefing" className="mt-3 inline-flex min-h-11 items-center text-[var(--accent)] underline">Try again</a>
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm text-[var(--muted)]">
            Index updated <ReaderTime value={briefing.snapshot.feed.generatedAt} />.
            {briefing.snapshot.cached ? " Showing the most recent available copy." : ""}
          </p>
          <p className="mt-2 text-sm text-[var(--muted)]">
            {briefing.snapshot.feed.countries.filter((country) => !country.articles.length).length} of {briefing.snapshot.feed.countries.length} mapped countries and territories currently show no articles in this index. <Link href="/status" prefetch={false} className="text-[var(--accent)] underline">Check feed status</Link>.
          </p>
          {briefing.stories.length ? (
            <ol className="mt-7 grid gap-3">
              {briefing.stories.map((story) => {
                const href = storyHref(story);
                const publisher = story.articles.find((article) => publisherArticleUrl(article.originalUrl));
                const publisherHref = publisher && publisherArticleUrl(publisher.originalUrl)?.href;
                return (
                  <li key={story.id} className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-5">
                    <p className="mb-1 text-xs text-[var(--muted)]">{story.category} · <ReaderTime value={story.lastUpdatedAt} /></p>
                    <h2 className="text-lg font-semibold leading-tight">
                      {href ? <Link href={href} prefetch={false} className="underline decoration-[var(--line)] underline-offset-4 hover:text-[var(--accent)]">{story.headline}</Link> : story.headline}
                    </h2>
                    {publisher && publisherHref ? <p className="mt-2 text-sm">
                      <a href={publisherHref} rel="noreferrer" className="inline-flex min-h-8 items-center text-[var(--accent)] underline">{publisher.source.publisherName}</a>
                    </p> : null}
                  </li>
                );
              })}
            </ol>
          ) : <p className="mt-8 text-sm text-[var(--muted)]">No global stories in the index have a publication time today (UTC).</p>}
        </>
      )}
    </ReaderPage>
  );
}
