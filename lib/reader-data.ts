import { cache } from "react";
import { countryCodeForName } from "./country-locale";
import { buildLiveEvents, eventsDescribeSameOccurrence } from "./live-news";
import { storyReportKey, storyScope } from "./story-links";
import type { Event, LiveArticle, LiveNewsPayload, LiveWorldNewsPayload, MapCountry } from "./types";
import { applyDetectedGeography, buildLiveWorldView, PREPARED_STORY_RETENTION_MS } from "./world-snapshot";

const PUBLIC_FEED_ORIGIN = "https://hemisphere-herald.belowalo2005.workers.dev";
const LEGACY_FEED_ORIGIN = "https://worldpulse.belowalo2005.workers.dev";
const MAX_FEED_BYTES = 16 * 1024 * 1024;
const CACHE_MS = 45_000;
const STALE_LIMIT_MS = 15 * 60_000;
const MAX_RECENT_FALLBACK_ARTICLES = 40;

type ReaderSnapshot = { feed: LiveWorldNewsPayload; fetchedAt: number; cached: boolean };
let lastGoodSnapshot: ReaderSnapshot | undefined;

function isLiveArticle(value: unknown): value is LiveArticle {
  if (!value || typeof value !== "object") return false;
  const article = value as Record<string, unknown>;
  return ["id", "title", "url", "publisherName", "publisherUrl", "publishedAt"]
    .every((name) => typeof article[name] === "string") &&
    ["description", "originalTitle", "originalDescription", "originalLanguage", "imageUrl"]
      .every((name) => article[name] === undefined || typeof article[name] === "string");
}

function isLiveWorld(value: unknown): value is LiveWorldNewsPayload {
  if (!value || typeof value !== "object") return false;
  const feed = value as Partial<LiveWorldNewsPayload>;
  return feed.scope === "world-live" &&
    typeof feed.generatedAt === "string" && Number.isFinite(Date.parse(feed.generatedAt)) &&
    feed.global?.scope === "global" &&
    Array.isArray(feed.global.articles) && feed.global.articles.every(isLiveArticle) &&
    Array.isArray(feed.countries) && feed.countries.every((item) =>
      item && typeof item.countryName === "string" && typeof item.generatedAt === "string" &&
      Array.isArray(item.articles) && item.articles.every(isLiveArticle),
    );
}

async function readFeed(response: Response) {
  const reader = response.body?.getReader();
  if (!response.ok || !reader) throw new Error("Live reporting is temporarily unavailable.");
  const decoder = new TextDecoder();
  const pieces: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_FEED_BYTES) throw new Error("Live reporting exceeded the reader limit.");
      pieces.push(decoder.decode(value, { stream: true }));
    }
    pieces.push(decoder.decode());
    const feed: unknown = JSON.parse(pieces.join(""));
    if (!isLiveWorld(feed)) throw new Error("Live reporting returned an unexpected response.");
    return feed;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export const getReaderSnapshot = cache(async (): Promise<ReaderSnapshot> => {
  const now = Date.now();
  if (lastGoodSnapshot && now - lastGoodSnapshot.fetchedAt < CACHE_MS) return lastGoodSnapshot;

  let failure: unknown;
  // Origins are fixed by application configuration, never reader request headers.
  const origins = new Set([process.env.WORLD_PULSE_ORIGIN?.trim(), PUBLIC_FEED_ORIGIN, LEGACY_FEED_ORIGIN].filter(Boolean));
  for (const origin of origins) try {
    const url = new URL("/api/live-news?scope=world-live", origin);
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    const feed = await readFeed(response);
    if (lastGoodSnapshot && Date.parse(feed.generatedAt) < Date.parse(lastGoodSnapshot.feed.generatedAt)) {
      throw new Error("Live reporting returned an older snapshot.");
    }
    lastGoodSnapshot = { feed, fetchedAt: now, cached: false };
    return lastGoodSnapshot;
  } catch (error) { failure = error; }
  if (lastGoodSnapshot && now - lastGoodSnapshot.fetchedAt < STALE_LIMIT_MS) {
    return { ...lastGoodSnapshot, cached: true };
  }
  console.warn("Reader feed unavailable", failure instanceof Error ? failure.message : "Unknown feed error");
  throw failure;
});

function countryDirectory(feed: LiveWorldNewsPayload): MapCountry[] {
  return feed.countries.map(({ countryName: name }) => ({
    name,
    mapId: name,
    iso2: countryCodeForName(name) ?? undefined,
    events: [],
  }));
}

function containsReport(event: Event, reportKey: string) {
  return event.articles.some((article) => storyReportKey(article.originalUrl) === reportKey);
}

export function validStoryAddress(scope: string, reportKey: string) {
  return scope.length <= 100 &&
    /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(scope) &&
    /^[a-f0-9]{16}$/.test(reportKey);
}

export function findStoryInSnapshot(feed: LiveWorldNewsPayload, scope: string, reportKey: string) {
  if (!validStoryAddress(scope, reportKey)) return null;
  const directory = countryDirectory(feed);
  const country = scope === "global" ? undefined : directory.find((entry) => storyScope(entry.name) === scope);
  if (!country && scope !== "global") return null;
  const entry = country && feed.countries.find(({ countryName }) => countryName === country.name);
  const countryEntries = entry ? [entry] : [];
  const world = buildLiveWorldView(feed.global, countryEntries, directory, feed.generatedAt);
  const current = country ? world.countryFeeds[country.name]?.events ?? [] : world.globalFeed.events;

  let event = current.find((item) => containsReport(item, reportKey)) ??
    world.globalFeed.events.find((item) => containsReport(item, reportKey));

  if (!event) {
    // A shared report can still be in the published index after falling out of
    // the displayed set. Anchor a bounded replay on its retained publisher URL.
    const available = [...(entry?.articles ?? []), ...feed.global.articles];
    const anchor = available.find((article) => storyReportKey(article.url) === reportKey);
    const cutoff = Date.parse(feed.generatedAt) - PREPARED_STORY_RETENTION_MS;
    if (anchor && Date.parse(anchor.publishedAt) >= cutoff) {
      const anchoredPayload: LiveNewsPayload = {
        ...feed.global,
        countryName: country?.name ?? null,
        scope: country ? "country" : "global",
        articles: [anchor],
      };
      const [original] = buildLiveEvents(anchoredPayload, country ?? null);
      if (original) {
        const replay = buildLiveEvents({
          ...anchoredPayload,
          articles: [anchor, ...available.filter((article) => article !== anchor).slice(0, MAX_RECENT_FALLBACK_ARTICLES)],
        }, country ?? null);
        const cluster = replay.find((item) => containsReport(item, reportKey)) ??
          replay.find((item) => eventsDescribeSameOccurrence(original, item)) ??
          original;
        event = applyDetectedGeography(cluster, directory, country);
      }
    }
  }

  if (!event) return null;
  return {
    event,
    countryName: country?.name ?? null,
    related: current.filter((item) => item.id !== event.id && item.category === event.category).slice(0, 3),
  };
}

async function getArchivedReaderStory(scope: string, reportKey: string) {
  const params = new URLSearchParams({ scope, key: reportKey });
  const origins = new Set([process.env.WORLD_PULSE_ORIGIN?.trim(), PUBLIC_FEED_ORIGIN].filter(Boolean));
  for (const origin of origins) {
    try {
      const response = await fetch(new URL(`/api/story-archive?${params}`, origin), {
        cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(4_000),
      });
      if (!response.ok) continue;
      const archive = await response.json() as { article?: LiveArticle; countryName?: string | null };
      if (!isLiveArticle(archive.article) || storyReportKey(archive.article.url) !== reportKey) continue;
      const countryName = typeof archive.countryName === "string" ? archive.countryName : null;
      const [event] = buildLiveEvents({
        scope: countryName ? "country" : "global",
        countryName,
        generatedAt: new Date().toISOString(),
        refreshAfterSeconds: 60,
        provider: "Hemisphere Herald archive",
        articles: [archive.article],
      }, countryName ? { name: countryName } : null);
      if (event) return { event, countryName, related: [] as Event[] };
    } catch {
      // Try the configured public fallback when the archive origin is unavailable.
    }
  }
  return null;
}

export const getReaderStory = cache(async (scope: string, reportKey: string) => {
  if (!validStoryAddress(scope, reportKey)) return { state: "missing" as const };
  let unavailable = false;
  try {
    const snapshot = await getReaderSnapshot();
    const story = findStoryInSnapshot(snapshot.feed, scope, reportKey);
    if (story) return { state: "ready" as const, story, cached: snapshot.cached, archived: false };
    unavailable = snapshot.cached;
  } catch {
    unavailable = true;
  }
  const story = await getArchivedReaderStory(scope, reportKey);
  if (story) return { state: "ready" as const, story, cached: false, archived: true };
  return { state: unavailable ? "unavailable" as const : "missing" as const };
});
