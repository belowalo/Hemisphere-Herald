import { describe, expect, it } from "vitest";
import { describeCountryCoverage, latestArticleTimestamp } from "@/lib/feed-status";
import type { CountryCoverage } from "@/lib/types";

const checked = "2026-12-14T02:00:00Z";
const recent = { lastSuccessfulScan: checked, now: Date.parse(checked) + 60_000, refreshFailed: false };
const coverage: CountryCoverage = {
  lastCheckedAt: checked,
  scanStatus: "ok",
  latestArticleAt: "2026-12-14T01:30:00Z",
  usingRetainedArticles: false,
};

describe("country coverage status", () => {
  it("keeps the latest article separate from the last scan and input order", () => {
    expect(latestArticleTimestamp([
      { publishedAt: "2026-12-14T00:30:00Z" },
      { publishedAt: "2026-12-14T01:30:00Z" },
      { publishedAt: "invalid" },
    ])).toBe("2026-12-14T01:30:00.000Z");
    expect(latestArticleTimestamp([])).toBeNull();
  });

  it("distinguishes a delayed scan from upstream failure and a failed browser refresh", () => {
    expect(describeCountryCoverage({ ...recent, now: recent.now + 3 * 3_600_000, coverage })).toMatch(/scan delayed/);
    expect(describeCountryCoverage({ ...recent, coverage: { ...coverage, scanStatus: "failed" } })).toBe("News providers temporarily unavailable");
    expect(describeCountryCoverage({ ...recent, refreshFailed: true, coverage })).toMatch(/Live feed unavailable/);
  });

  it("identifies retained coverage from a successful empty scan", () => {
    expect(describeCountryCoverage({ ...recent, coverage: { ...coverage, usingRetainedArticles: true } }))
      .toMatch(/no new matches.*earlier stories shown/);
  });
});
