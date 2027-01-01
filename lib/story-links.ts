import type { Event } from "./types";

const REPORT_HASH_OFFSET = BigInt("14695981039346656037");
const REPORT_HASH_PRIME = BigInt("1099511628211");

export function publisherArticleUrl(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

export function storyReportKey(value: string) {
  const url = publisherArticleUrl(value);
  if (!url) return null;

  // Drop attribution parameters; preserve query parameters that identify articles.
  for (const parameter of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(parameter) || /^(?:fbclid|gclid|mc_cid|mc_eid|oc)$/i.test(parameter)) {
      if (parameter.toLowerCase() !== "oc" || url.hostname === "news.google.com") {
        url.searchParams.delete(parameter);
      }
    }
  }
  url.searchParams.sort();
  const identity = url.host + url.pathname + url.search;
  let hash = REPORT_HASH_OFFSET;
  for (let index = 0; index < identity.length; index += 1) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(identity.charCodeAt(index))) * REPORT_HASH_PRIME);
  }
  return hash.toString(16).padStart(16, "0");
}

export function storyScope(countryName?: string) {
  return countryName?.normalize("NFKC").trim().toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "global";
}

export function storyHref(event: Event, countryName?: string) {
  const anchor = event.articles
    .flatMap((article) => {
      const key = storyReportKey(article.originalUrl);
      const publishedAt = Date.parse(article.publishedAt);
      return key ? [{ key, publishedAt: Number.isFinite(publishedAt) ? publishedAt : Infinity }] : [];
    })
    .sort((left, right) => left.publishedAt - right.publishedAt || left.key.localeCompare(right.key))[0];
  return anchor ? `/story/${encodeURIComponent(storyScope(countryName))}/${anchor.key}` : null;
}
