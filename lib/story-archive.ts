import { storyReportKey } from "./story-links";
import type { LiveArticle } from "./types";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PER_SCOPE = 120;

export function retainStoryArchive(previous: LiveArticle[], current: LiveArticle[], now = Date.now()) {
  const recent = [...current, ...previous].filter((article) => {
    const timestamp = Date.parse(article.publishedAt);
    return timestamp >= now - RETENTION_MS && timestamp <= now + 6 * 3_600_000;
  }).sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
  const unique = new Map<string, LiveArticle>();
  for (const article of recent) {
    const key = storyReportKey(article.url);
    if (key && !unique.has(key)) unique.set(key, article);
    if (unique.size === MAX_PER_SCOPE) break;
  }
  return [...unique.values()];
}

export function findArchivedReport(articles: LiveArticle[], key: string, now = Date.now()) {
  return articles.find((article) => Date.parse(article.publishedAt) >= now - RETENTION_MS && storyReportKey(article.url) === key);
}
