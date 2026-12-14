import { readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { buildLiveWorldView } from "@/lib/world-snapshot";
import { countryCodeForName } from "@/lib/country-locale";
import { scoringWeights } from "@/lib/scoring";
import type { LiveWorldNewsPayload, Event, MapCountry } from "@/lib/types";

const inputPath = process.env.HERALD_REPLAY_INPUT;
const outputPath = process.env.HERALD_REPLAY_OUTPUT;

it.skipIf(!inputPath || !outputPath)("replays a captured world feed against the installed scoring rules", () => {
  const feed = JSON.parse(readFileSync(inputPath!, "utf8")) as LiveWorldNewsPayload;
  const geometry = JSON.parse(readFileSync("public/countries.geojson", "utf8")) as {
    features: { id: string; properties: { name: string } }[];
  };
  const countries: MapCountry[] = geometry.features.map(({ id, properties }) => ({
    mapId: String(id),
    name: properties.name,
    iso2: countryCodeForName(properties.name) ?? undefined,
    events: [],
  }));
  vi.setSystemTime(new Date(feed.generatedAt));
  const start = performance.now();
  const world = buildLiveWorldView(feed.global, feed.countries, countries, feed.generatedAt);
  const durationMs = Math.round(performance.now() - start);
  const shape = (country: string, event: Event) => ({
    country, id: event.id, headline: event.headline, score: event.importanceScore,
    label: event.importanceLabel, input: event.scoringInput,
    components: event.scoringComponents, articles: event.articles.map(a => ({
      publisher: a.source.publisherName, headline: a.headline, url: a.originalUrl,
    })),
  });
  const events = [
    ...world.globalFeed.events.map(e=>shape("Global",e)),
    ...Object.entries(world.countryFeeds).flatMap(([name, bucket])=>bucket.events.map(e=>shape(name,e))),
  ];
  expect(countries).toHaveLength(215);
  expect(events.length).toBeGreaterThan(1000);
  writeFileSync(outputPath!, JSON.stringify({
    generatedAt: feed.generatedAt, durationMs, weights: scoringWeights, events,
  }));
  vi.useRealTimers();
}, 60_000);
