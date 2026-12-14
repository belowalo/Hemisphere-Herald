import { findArchivedReport, retainStoryArchive } from "../lib/story-archive";
import { storyScope } from "../lib/story-links";
import { COUNTRY_SCAN_FRESHNESS_MS, latestArticleTimestamp } from "../lib/feed-status";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildLiveEvents } from "../lib/live-news";
import { textMatchesCountryName } from "../lib/country-terms";
import { isNonEventNewsTitle } from "../lib/news-quality";
import type {
  LiveArticle,
  LiveNewsPayload,
  LiveWorldNewsPayload,
  MapNewsCountryPayload,
  MapNewsPayload,
} from "../lib/types";
import { handleLiveNews } from "../worker/live-news";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_DIR = resolve(SERVER_DIR, "..");
const DEFAULT_DATA_PATH = resolve(REPOSITORY_DIR, ".runtime", "world-live.json");
const ARTICLE_RETENTION_MS = 8 * 24 * 60 * 60_000;
const FUTURE_TOLERANCE_MS = 6 * 60 * 60_000;
const MAX_ARTICLES_PER_COUNTRY = 60;
const MAX_EVENTS_PER_COUNTRY = 24;
const PRIORITY_EVENTS_WITH_FULL_COVERAGE = 6;
const EVENT_ENRICHMENTS_PER_REFRESH = 6;
const EVENT_ENRICHMENT_CONCURRENCY = 2;
const GLOBAL_REFRESH_MS = 5 * 60_000;
const COUNTRY_RETRY_DELAY_MS = 750;
const COUNTRY_DEADLINE_MS = 120_000;
const COLLECTOR_IDLE_DEADLINE_MS = 180_000;
const EXPECTED_EMPTY_COUNTRIES = new Set([
  "Fr. S. Antarctic Lands",
  "Heard I. and McDonald Is.",
  "Siachen Glacier",
]);

export interface PersistedCollectorState {
  version: 1;
  startedAt: string;
  updatedAt: string;
  completedCycleAt: string | null;
  cycleNumber: number;
  global: LiveNewsPayload | null;
  countries: Record<string, MapNewsCountryPayload>;
  lastAttemptAt: Record<string, string>;
  failedCountryScans?: Record<string, string>;
  archivedReports?: Record<string, LiveArticle[]>;
}

interface CollectorRuntime {
  state: PersistedCollectorState;
  countryNames: string[];
  revision: number;
  cachedRevision: number;
  cachedWorldPayload: string | null;
  persistChain: Promise<void>;
  lastCountryProgressAt: number;
  activeCountries: Map<number, { countryName: string; startedAt: number }>;
}

interface CountryGeometry {
  features?: Array<{ properties?: { name?: string } }>;
}

type FetchImplementation = typeof fetch;

function nowIso() {
  return new Date().toISOString();
}

function delay(milliseconds: number) {
  return new Promise<void>((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function isCurrentArticle(article: LiveArticle, now = Date.now()) {
  const publishedAt = Date.parse(article.publishedAt);
  return (
    Number.isFinite(publishedAt) &&
    now - publishedAt <= ARTICLE_RETENTION_MS &&
    publishedAt - now <= FUTURE_TOLERANCE_MS
  );
}

function articleKey(article: LiveArticle) {
  return article.url || article.id || article.title;
}

function isValidCountryArticle(countryName: string, article: LiveArticle) {
  return (
    !isNonEventNewsTitle(article.title) &&
    textMatchesCountryName(
      `${article.title} ${article.description ?? ""}`,
      countryName,
    )
  );
}

export function selectDiverseCountryArticles(
  countryName: string,
  articles: LiveArticle[],
  limit = MAX_ARTICLES_PER_COUNTRY,
  now = Date.now(),
) {
  const ranked = articles
    .filter((article) => isValidCountryArticle(countryName, article))
    .sort(
    (left, right) =>
      Date.parse(right.publishedAt) - Date.parse(left.publishedAt),
  );
  if (ranked.length <= limit) return ranked;

  const events = buildLiveEvents(
    {
      countryName,
      scope: "country",
      generatedAt: new Date(now).toISOString(),
      refreshAfterSeconds: 60,
      provider: "Hemisphere Herald live collector",
      articles: ranked,
    },
    { name: countryName },
  );
  const originalsByUrl = new Map(
    ranked.map((article) => [article.url, article] as const),
  );
  const retainedEvents = events.slice(0, MAX_EVENTS_PER_COUNTRY);
  const selected: LiveArticle[] = [];
  const selectedKeys = new Set<string>();

  const addVisibleArticle = (eventIndex: number, sourceDepth: number) => {
    const visibleArticle = retainedEvents[eventIndex]?.articles[sourceDepth];
    if (!visibleArticle) return false;
    const original = originalsByUrl.get(visibleArticle.originalUrl);
    if (!original) return false;
    const key = articleKey(original);
    if (selectedKeys.has(key)) return false;
    selected.push(original);
    selectedKeys.add(key);
    return true;
  };

  // Keep breadth first, then preserve up to five independent publishers for
  // the leading events before distributing remaining slots across the rest.
  for (let eventIndex = 0; eventIndex < retainedEvents.length; eventIndex += 1) {
    addVisibleArticle(eventIndex, 0);
    if (selected.length === limit) return selected;
  }
  for (let sourceDepth = 1; sourceDepth < 5; sourceDepth += 1) {
    for (
      let eventIndex = 0;
      eventIndex < Math.min(
        PRIORITY_EVENTS_WITH_FULL_COVERAGE,
        retainedEvents.length,
      );
      eventIndex += 1
    ) {
      addVisibleArticle(eventIndex, sourceDepth);
      if (selected.length === limit) return selected;
    }
  }
  for (let sourceDepth = 1; sourceDepth < 5; sourceDepth += 1) {
    for (
      let eventIndex = PRIORITY_EVENTS_WITH_FULL_COVERAGE;
      eventIndex < retainedEvents.length;
      eventIndex += 1
    ) {
      addVisibleArticle(eventIndex, sourceDepth);
      if (selected.length === limit) return selected;
    }
  }

  return selected;
}

export async function enrichCountryFeed(
  countryName: string,
  feed: MapNewsCountryPayload,
  cycleNumber: number,
  fetchImpl: FetchImplementation,
) {
  if (!feed.articles.length) return feed;
  const events = buildLiveEvents(
    {
      countryName,
      scope: "country",
      generatedAt: feed.generatedAt,
      refreshAfterSeconds: 60,
      provider: "Hemisphere Herald live collector",
      articles: feed.articles,
    },
    { name: countryName },
  );
  if (!events.length) return feed;

  const priorityTargetCount = Math.min(5, events.length);
  const targets = events.slice(0, priorityTargetCount);
  if (events.length > priorityTargetCount) {
    const rotatingIndex =
      priorityTargetCount +
      (cycleNumber % (events.length - priorityTargetCount));
    targets.push(events[rotatingIndex]);
  }
  const coverage: LiveArticle[] = [];
  const enrichmentTargets = targets.slice(0, EVENT_ENRICHMENTS_PER_REFRESH);
  for (
    let index = 0;
    index < enrichmentTargets.length;
    index += EVENT_ENRICHMENT_CONCURRENCY
  ) {
    const batch = enrichmentTargets.slice(
      index,
      index + EVENT_ENRICHMENT_CONCURRENCY,
    );
    const results = await Promise.all(
      batch.map(async (event) => {
        const url = new URL("https://worldpulse.internal/api/live-news");
        url.searchParams.set("scope", "event");
        url.searchParams.set("mode", "background");
        url.searchParams.set("country", countryName);
        url.searchParams.set("headline", event.headline);
        try {
          const response = await handleLiveNews(new Request(url), fetchImpl);
          if (!response.ok) return [];
          const payload = (await response.json()) as LiveNewsPayload;
          return payload.scope === "event" && Array.isArray(payload.articles)
            ? payload.articles
            : [];
        } catch (error) {
          console.warn(JSON.stringify({
            event: "country_event_enrichment_failed",
            countryName,
            headline: event.headline,
            error: error instanceof Error ? error.message : "unknown error",
          }));
          return [];
        }
      }),
    );
    for (const articles of results) {
      coverage.push(...articles);
    }
  }
  if (!coverage.length) return feed;
  return mergeCountryFeed(
    countryName,
    feed,
    {
      ...feed,
      articles: [...feed.articles, ...coverage],
    },
  );
}

export function mergeCountryFeed(
  countryName: string,
  current: MapNewsCountryPayload | undefined,
  incoming: MapNewsCountryPayload | undefined,
  now = Date.now(),
): MapNewsCountryPayload {
  const articles = new Map<string, LiveArticle>();
  for (const article of [...(incoming?.articles ?? []), ...(current?.articles ?? [])]) {
    if (
      !isCurrentArticle(article, now) ||
      !isValidCountryArticle(countryName, article)
    ) {
      continue;
    }
    const key = articleKey(article);
    if (!articles.has(key)) articles.set(key, article);
  }
  const mergedArticles = selectDiverseCountryArticles(
    countryName,
    [...articles.values()],
    MAX_ARTICLES_PER_COUNTRY,
    now,
  );
  return {
    countryName,
    generatedAt: incoming?.generatedAt ?? current?.generatedAt ?? nowIso(),
    available: mergedArticles.length > 0,
    articles: mergedArticles,
    scan: incoming?.scan ?? current?.scan,
  };
}

function emptyGlobalFeed(): LiveNewsPayload {
  return {
    countryName: null,
    scope: "global",
    generatedAt: "1970-01-01T00:00:00.000Z",
    refreshAfterSeconds: 60,
    provider: "Hemisphere Herald live server is starting",
    degraded: true,
    articles: [],
  };
}

function emptyCountry(countryName: string): MapNewsCountryPayload {
  return {
    countryName,
    generatedAt: "1970-01-01T00:00:00.000Z",
    available: false,
    articles: [],
  };
}

export function buildWorldPayload(
  state: PersistedCollectorState,
  countryNames: string[],
): LiveWorldNewsPayload {
  return {
    scope: "world-live",
    generatedAt: state.updatedAt,
    refreshAfterSeconds: 60,
    provider: "Hemisphere Herald continuous Oracle country index",
    global: state.global ?? emptyGlobalFeed(),
    countries: countryNames.map((countryName) => {
      const country = state.countries[countryName] ?? emptyCountry(countryName);
      const articles = country.articles
        .filter((article) => isValidCountryArticle(countryName, article))
        .slice(0, MAX_ARTICLES_PER_COUNTRY);
      return {
        ...country,
        available: articles.length > 0,
        articles,
        coverage: {
          lastCheckedAt: state.lastAttemptAt[countryName] ?? null,
          scanStatus: state.failedCountryScans?.[countryName]
            ? "failed"
            : !country.scan ? "unknown"
            : country.scan.succeeded === 0 ? "failed"
            : country.scan.succeeded < country.scan.attempts ? "partial" : "ok",
          latestArticleAt: latestArticleTimestamp(articles),
          usingRetainedArticles: articles.length > 0 && (
            Boolean(state.failedCountryScans?.[countryName]) || country.scan?.matches === 0
          ),
        },
      };
    }),
  };
}

export function bootstrapProgress(
  state: PersistedCollectorState,
  countryNames: string[],
) {
  const attemptedCountries = countryNames.filter(
    (countryName) => Boolean(state.lastAttemptAt[countryName]),
  ).length;
  const countriesWithNews = countryNames.filter(
    (countryName) => (state.countries[countryName]?.articles.length ?? 0) > 0,
  ).length;
  const ready =
    Boolean(state.global?.articles.length) &&
    attemptedCountries === countryNames.length;
  return {
    ready,
    attemptedCountries,
    countriesWithNews,
    totalCountries: countryNames.length,
    cycleNumber: state.cycleNumber,
    completedCycleAt: state.completedCycleAt,
    globalGeneratedAt: state.global?.generatedAt ?? null,
  };
}

export function countryFreshness(
  state: PersistedCollectorState,
  countryNames: string[],
  now = Date.now(),
) {
  const staleCountries = countryNames.filter((name) => {
    const timestamp = Date.parse(state.countries[name]?.generatedAt ?? "");
    return !Number.isFinite(timestamp) || now - timestamp > COUNTRY_SCAN_FRESHNESS_MS;
  });
  return { countryDataFresh: staleCountries.length === 0, staleCountries };
}

export function collectorProgressHealthy(
  lastCountryProgressAt: number,
  activeCountries: Iterable<{ startedAt: number }>,
  now = Date.now(),
) {
  return now - lastCountryProgressAt <= COLLECTOR_IDLE_DEADLINE_MS &&
    [...activeCountries].every(({ startedAt }) => now - startedAt <= COUNTRY_DEADLINE_MS);
}

async function loadCountryNames() {
  const geometryPath = resolve(REPOSITORY_DIR, "public", "countries.geojson");
  const geometry = JSON.parse(await readFile(geometryPath, "utf8")) as CountryGeometry;
  const countryNames = [
    ...new Set(
      (geometry.features ?? [])
        .map((feature) => feature.properties?.name?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  if (!countryNames.length) throw new Error("World geometry contains no countries.");
  return countryNames;
}

function initialState(): PersistedCollectorState {
  const startedAt = nowIso();
  return {
    version: 1,
    startedAt,
    updatedAt: startedAt,
    completedCycleAt: null,
    cycleNumber: 0,
    global: null,
    countries: {},
    lastAttemptAt: {},
  };
}

async function loadState(dataPath: string) {
  try {
    const candidate = JSON.parse(await readFile(dataPath, "utf8")) as PersistedCollectorState;
    if (
      candidate.version === 1 &&
      candidate.countries &&
      candidate.lastAttemptAt
    ) {
      return candidate;
    }
  } catch {
    // A first boot or incomplete previous write starts with a clean index.
  }
  return initialState();
}

async function persistState(runtime: CollectorRuntime, dataPath: string) {
  const payload = JSON.stringify(runtime.state);
  const temporaryPath = `${dataPath}.tmp`;
  runtime.persistChain = runtime.persistChain.catch(() => undefined).then(async () => {
    await mkdir(dirname(dataPath), { recursive: true });
    await writeFile(temporaryPath, payload, "utf8");
    await rename(temporaryPath, dataPath);
  });
  await runtime.persistChain;
}

function markChanged(runtime: CollectorRuntime) {
  runtime.state.updatedAt = nowIso();
  runtime.revision += 1;
}

async function refreshGlobal(
  runtime: CollectorRuntime,
  fetchImpl: FetchImplementation,
  dataPath: string,
) {
  const response = await handleLiveNews(
    new Request("https://worldpulse.internal/api/live-news?scope=global"),
    fetchImpl,
  );
  if (!response.ok) throw new Error(`Global refresh failed with HTTP ${response.status}.`);
  const payload = (await response.json()) as LiveNewsPayload;
  if (payload.scope !== "global" || !Array.isArray(payload.articles)) {
    throw new Error("Global refresh returned an invalid payload.");
  }
  const archive = runtime.state.archivedReports ??= {};
  archive.global = retainStoryArchive(archive.global ?? [], [
    ...payload.articles.slice(0, 30), ...(runtime.state.global?.articles.slice(0, 30) ?? []),
  ]);
  runtime.state.global = payload;
  markChanged(runtime);
  await persistState(runtime, dataPath);
}

async function refreshCountry(
  runtime: CollectorRuntime,
  countryName: string,
  fetchImpl: FetchImplementation,
) {
  const url = new URL("https://worldpulse.internal/api/live-news");
  url.searchParams.set("scope", "map");
  url.searchParams.set("countries", countryName);
  const response = await handleLiveNews(new Request(url), fetchImpl);
  if (!response.ok) throw new Error(`${countryName} refresh failed with HTTP ${response.status}.`);
  const payload = (await response.json()) as MapNewsPayload;
  if (payload.scope !== "map" || !Array.isArray(payload.countries)) {
    throw new Error(`${countryName} refresh returned an invalid payload.`);
  }
  const incoming = payload.countries.find((country) => country.countryName === countryName);
  if (!incoming || incoming.scan?.succeeded === 0) {
    throw new Error(`${countryName} could not reach a news provider.`);
  }
  const previous = runtime.state.countries[countryName];
  const merged = mergeCountryFeed(countryName, previous, incoming);
  const previousScan = Date.parse(runtime.state.countries[countryName]?.generatedAt ?? "");
  // After an outage, restore current coverage for the whole world first.
  // Normal subsequent passes resume deeper publisher enrichment.
  const recovering = !Number.isFinite(previousScan) || Date.now() - previousScan > COUNTRY_SCAN_FRESHNESS_MS;
  runtime.state.countries[countryName] = recovering ? merged : await enrichCountryFeed(
    countryName, merged, runtime.state.cycleNumber, fetchImpl,
  );
  const archive = runtime.state.archivedReports ??= {};
  archive[countryName] = retainStoryArchive(archive[countryName] ?? [], [
    ...runtime.state.countries[countryName].articles, ...(previous?.articles ?? []),
  ]);
  console.log(JSON.stringify({
    event: "country_refresh_completed", countryName,
    generatedAt: merged.generatedAt,
    articles: runtime.state.countries[countryName].articles.length,
    recoveryScan: recovering,
  }));
}

function countriesByOldestAttempt(runtime: CollectorRuntime) {
  return [...runtime.countryNames].sort((left, right) => {
    const leftAttempt = Date.parse(runtime.state.lastAttemptAt[left] ?? "1970-01-01");
    const rightAttempt = Date.parse(runtime.state.lastAttemptAt[right] ?? "1970-01-01");
    return leftAttempt - rightAttempt;
  });
}

async function countryCollectorLoop(
  runtime: CollectorRuntime,
  fetchImpl: FetchImplementation,
  dataPath: string,
  concurrency: number,
) {
  while (true) {
    const queue = countriesByOldestAttempt(runtime);
    let nextIndex = 0;
    let completedSincePersist = 0;
    const workers = Array.from(
      { length: Math.max(1, Math.min(concurrency, queue.length)) },
      async (_, workerId) => {
        while (nextIndex < queue.length) {
          const countryName = queue[nextIndex];
          nextIndex += 1;
          runtime.activeCountries.set(workerId, { countryName, startedAt: Date.now() });
          try {
            await refreshCountry(runtime, countryName, fetchImpl);
            if (runtime.state.failedCountryScans) delete runtime.state.failedCountryScans[countryName];
          } catch (error) {
            (runtime.state.failedCountryScans ??= {})[countryName] = nowIso();
            console.warn(JSON.stringify({
              event: "country_refresh_failed",
              countryName,
              error: error instanceof Error ? error.message : "unknown error",
            }));
          } finally {
            runtime.activeCountries.delete(workerId);
            runtime.lastCountryProgressAt = Date.now();
            runtime.state.lastAttemptAt[countryName] = nowIso();
            markChanged(runtime);
            completedSincePersist += 1;
            if (completedSincePersist >= 5) {
              completedSincePersist = 0;
              try {
                await persistState(runtime, dataPath);
              } catch (error) {
                console.error(JSON.stringify({ event: "country_persist_failed", error: String(error) }));
              }
            }
          }
          await delay(COUNTRY_RETRY_DELAY_MS);
        }
      },
    );
    await Promise.all(workers);
    runtime.state.cycleNumber += 1;
    runtime.state.completedCycleAt = nowIso();
    markChanged(runtime);
    await persistState(runtime, dataPath);
  }
}

async function globalCollectorLoop(
  runtime: CollectorRuntime,
  fetchImpl: FetchImplementation,
  dataPath: string,
) {
  while (true) {
    try {
      await refreshGlobal(runtime, fetchImpl, dataPath);
    } catch (error) {
      console.warn(JSON.stringify({
        event: "global_refresh_failed",
        error: error instanceof Error ? error.message : "unknown error",
      }));
    }
    await delay(GLOBAL_REFRESH_MS);
  }
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: string,
  cacheControl = "no-store",
) {
  response.writeHead(status, {
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": cacheControl,
    "Content-Length": Buffer.byteLength(body),
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

function worldPayloadJson(runtime: CollectorRuntime) {
  if (
    runtime.cachedWorldPayload === null ||
    runtime.cachedRevision !== runtime.revision
  ) {
    runtime.cachedWorldPayload = JSON.stringify(
      buildWorldPayload(runtime.state, runtime.countryNames),
    );
    runtime.cachedRevision = runtime.revision;
  }
  return runtime.cachedWorldPayload;
}

function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  runtime: CollectorRuntime,
) {
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Origin": "*",
    });
    response.end();
    return;
  }
  if (request.method !== "GET") {
    sendJson(response, 405, JSON.stringify({ error: "Method not allowed." }));
    return;
  }
  const url = new URL(request.url ?? "/", "http://worldpulse.internal");
  const progress = bootstrapProgress(runtime.state, runtime.countryNames);
  const freshness = countryFreshness(runtime.state, runtime.countryNames);
  const collectorHealthy = collectorProgressHealthy(
    runtime.lastCountryProgressAt,
    runtime.activeCountries.values(),
  );
  if (url.pathname === "/healthz") {
    sendJson(response, collectorHealthy ? 200 : 503, JSON.stringify({
      status: !collectorHealthy ? "stalled" : !progress.ready ? "bootstrapping" :
        freshness.countryDataFresh ? "ready" : "recovering",
      collectorHealthy,
      ...freshness,
      activeCountries: [...runtime.activeCountries.values()],
      lastCountryProgressAt: new Date(runtime.lastCountryProgressAt).toISOString(),
      updatedAt: runtime.state.updatedAt,
      ...progress,
    }));
    return;
  }
  if (url.pathname === "/api/story-archive") {
    const scope = url.searchParams.get("scope");
    const key = url.searchParams.get("key") ?? "";
    const country = scope === "global" ? "global" : runtime.countryNames.find((name) => storyScope(name) === scope);
    const article = country && /^[0-9a-f]{16}$/.test(key)
      ? findArchivedReport(runtime.state.archivedReports?.[country] ?? [], key)
      : undefined;
    if (!article) {
      sendJson(response, 404, JSON.stringify({ error: "Archived report unavailable." }));
      return;
    }
    sendJson(response, 200, JSON.stringify({ article, countryName: country === "global" ? null : country }));
    return;
  }
  if (url.pathname === "/api/live-news" && url.searchParams.get("scope") === "country-live") {
    const country = url.searchParams.get("country") ?? "";
    if (!runtime.countryNames.includes(country)) {
      sendJson(response, 404, JSON.stringify({ error: "Unknown map country." }));
      return;
    }
    if (!runtime.state.countries[country]) {
      sendJson(response, 503, JSON.stringify({ error: "Country coverage is still loading." }));
      return;
    }
    const index = buildWorldPayload(runtime.state, [country]);
    index.global = { ...index.global, articles: index.global.articles.slice(0, 12) };
    index.countries[0].articles = index.countries[0].articles.slice(0, 20);
    sendJson(response, 200, JSON.stringify(index));
    return;
  }
  if (
    url.pathname === "/api/live-news" &&
    url.searchParams.get("scope") === "world-live"
  ) {
    if (!progress.ready) {
      sendJson(response, 503, JSON.stringify({
        error: "The first complete country cycle is still running.",
        ...progress,
      }));
      return;
    }
    sendJson(response, 200, worldPayloadJson(runtime), "public, max-age=30, must-revalidate");
    return;
  }
  if (url.pathname === "/api/diagnostics/world") {
    const payload = worldPayloadJson(runtime);
    const countriesWithNews = runtime.countryNames.filter(
      (countryName) =>
        (runtime.state.countries[countryName]?.articles.length ?? 0) > 0,
    ).length;
    const missingInhabitedCountries = runtime.countryNames.filter(
      (countryName) =>
        !EXPECTED_EMPTY_COUNTRIES.has(countryName) &&
        !(runtime.state.countries[countryName]?.articles.length ?? 0),
    );
    const expectedEmptyCountries = runtime.countryNames.filter(
      (countryName) => EXPECTED_EMPTY_COUNTRIES.has(countryName),
    );
    const inhabitedCountries =
      runtime.countryNames.length - expectedEmptyCountries.length;
    const diagnostics = {
      status:
        progress.ready && collectorHealthy && freshness.countryDataFresh && !missingInhabitedCountries.length
          ? "healthy"
          : "degraded",
      fresh: progress.ready && freshness.countryDataFresh,
      collectorHealthy,
      ...freshness,
      generatedAt: runtime.state.updatedAt,
      liveIndexGeneratedAt: runtime.state.updatedAt,
      liveIndexBytes: Buffer.byteLength(payload),
      totalCountries: runtime.countryNames.length,
      countriesWithNews,
      inhabitedCountries,
      inhabitedCountriesWithNews: countriesWithNews,
      missingInhabitedCountries,
      expectedEmptyCountries,
      globalEventCount: runtime.state.global?.articles.length ?? 0,
      providerHealth: runtime.state.global?.providers ?? [],
      bootstrap: progress,
    };
    sendJson(response, 200, JSON.stringify(diagnostics));
    return;
  }
  sendJson(response, 404, JSON.stringify({ error: "Not found." }));
}

export async function startOracleLiveServer(options: {
  readOnly?: boolean;
  dataPath?: string;
  port?: number;
  concurrency?: number;
  fetchImpl?: FetchImplementation;
} = {}) {
  const dataPath = options.dataPath ?? process.env.WORLD_PULSE_DATA_PATH ?? DEFAULT_DATA_PATH;
  const port = options.port ?? Number(process.env.PORT ?? 8787);
  const concurrency =
    options.concurrency ?? Number(process.env.WORLD_PULSE_CONCURRENCY ?? 2);
  const fetchImpl = options.fetchImpl ?? fetch;
  const countryNames = await loadCountryNames();
  const runtime: CollectorRuntime = {
    state: await loadState(dataPath),
    countryNames,
    revision: 1,
    cachedRevision: 0,
    cachedWorldPayload: null,
    persistChain: Promise.resolve(),
    lastCountryProgressAt: Date.now(),
    activeCountries: new Map(),
  };
  const server = createServer((request, response) =>
    handleRequest(request, response, runtime),
  );
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "0.0.0.0", () => resolveListen());
  });
  console.log(JSON.stringify({
    event: "worldpulse_live_server_started",
    port,
    countries: countryNames.length,
    concurrency,
    dataPath,
  }));
  if (options.readOnly) return { server, runtime };
  const watchdog = setInterval(() => {
    if (!collectorProgressHealthy(runtime.lastCountryProgressAt, runtime.activeCountries.values())) {
      console.error(JSON.stringify({
        event: "collector_watchdog_restart",
        activeCountries: [...runtime.activeCountries.values()],
        lastCountryProgressAt: runtime.lastCountryProgressAt,
      }));
      // systemd restarts the process. Termination also disposes of work that
      // ignored cancellation, so retries cannot accumulate orphan requests.
      process.exit(1);
    }
  }, 10_000);
  watchdog.unref();
  server.once("close", () => clearInterval(watchdog));
  const fatalLoopFailure = (error: unknown) => {
    console.error(JSON.stringify({ event: "collector_loop_failed", error: String(error) }));
    process.exit(1);
  };
  void globalCollectorLoop(runtime, fetchImpl, dataPath).catch(fatalLoopFailure);
  void countryCollectorLoop(runtime, fetchImpl, dataPath, concurrency).catch(fatalLoopFailure);
  return { server, runtime };
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  await startOracleLiveServer();
}
