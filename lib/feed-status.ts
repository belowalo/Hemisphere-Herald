import type { CountryCoverage, LiveArticle } from "./types";

export const COUNTRY_SCAN_FRESHNESS_MS = 2 * 60 * 60 * 1000;

export function latestArticleTimestamp(articles: Pick<LiveArticle, "publishedAt">[]) {
  let latest = Number.NEGATIVE_INFINITY;
  for (const article of articles) {
    const timestamp = Date.parse(article.publishedAt);
    if (timestamp > latest) latest = timestamp;
  }
  return Number.isFinite(latest) ? new Date(latest).toISOString() : null;
}

export function describeCountryCoverage({ coverage, lastSuccessfulScan, now, refreshFailed }: {
  coverage?: CountryCoverage;
  lastSuccessfulScan?: string | null;
  now: number;
  refreshFailed: boolean;
}) {
  if (refreshFailed) return "Live feed unavailable · last available news shown";
  const retained = coverage?.usingRetainedArticles;
  if (coverage?.scanStatus === "failed") {
    return retained ? "News providers unavailable · earlier stories shown" : "News providers temporarily unavailable";
  }
  const lastSuccess = Date.parse(lastSuccessfulScan ?? "");
  if (Number.isFinite(lastSuccess) && now - lastSuccess > COUNTRY_SCAN_FRESHNESS_MS) {
    return "Country scan delayed · last available news shown";
  }
  if (retained) return "Latest scan found no new matches · earlier stories shown";
  if (coverage?.scanStatus === "partial") return "Some news providers were unavailable";
  if (!coverage?.lastCheckedAt) return "Country scan time unavailable";
  return "Country scans run in the background";
}
