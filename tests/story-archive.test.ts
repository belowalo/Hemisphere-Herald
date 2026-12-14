import { expect, it } from "vitest";
import { findArchivedReport, retainStoryArchive } from "@/lib/story-archive";
import { storyReportKey } from "@/lib/story-links";
import type { LiveArticle } from "@/lib/types";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startOracleLiveServer } from "../server/oracle-live-server";

it("preserves aged-out share keys across a serialized collector restart and expires old reports", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const article: LiveArticle = {
    id: "1", title: "Original report", publisherName: "Newsroom", publisherUrl: "https://example.com/",
    url: "https://example.com/news/1", publishedAt: "2026-12-01T00:00:00Z",
  };
  const archive = retainStoryArchive([article], [{ ...article, url: `${article.url}?utm_source=feed` }], now);
  const restored = JSON.parse(JSON.stringify(archive)) as LiveArticle[];
  expect(restored).toHaveLength(1);
  expect(findArchivedReport(restored, storyReportKey(article.url)!, now)?.title).toBe(article.title);
  expect(findArchivedReport(restored, storyReportKey(article.url)!, Date.parse("2027-01-02T00:00:00Z"))).toBeUndefined();
});

it("serves a persisted report absent from the current country index after restarting the collector", async () => {
  const directory = await mkdtemp(join(tmpdir(), "herald-archive-"));
  const dataPath = join(directory, "collector.json");
  const now = new Date().toISOString();
  const article: LiveArticle = {
    id: "aged-out", title: "Canada archives an earlier report", publisherName: "Newsroom",
    publisherUrl: "https://example.com/", url: "https://example.com/news/archived",
    publishedAt: new Date(Date.now() - 10 * 86400_000).toISOString(),
  };
  try {
    await writeFile(dataPath, JSON.stringify({
      version: 1, startedAt: now, updatedAt: now, completedCycleAt: now, cycleNumber: 1,
      global: null, lastAttemptAt: { Canada: now },
      countries: { Canada: { countryName: "Canada", generatedAt: now, available: false, articles: [] } },
      archivedReports: { Canada: [article] },
    }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { server } = await startOracleLiveServer({ dataPath, port: 0, readOnly: true });
      try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Collector port unavailable");
        const base = `http://127.0.0.1:${address.port}`;
        const live = await fetch(`${base}/api/live-news?scope=country-live&country=Canada`);
        expect(live.status).toBe(200);
        expect(await live.json()).toMatchObject({ countries: [{ articles: [] }] });
        const archive = await fetch(`${base}/api/story-archive?scope=canada&key=${storyReportKey(article.url)}`);
        expect(archive.status).toBe(200);
        expect(await archive.json()).toEqual({ article, countryName: "Canada" });
      } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    }
  } finally {
    await rm(dataPath, { force: true });
    const { rmdir } = await import("node:fs/promises");
    await rmdir(directory);
  }
});
