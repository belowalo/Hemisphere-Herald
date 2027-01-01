import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = "https://hemisphere-herald.belowalo2005.workers.dev";
  return ["/", "/about", "/briefing", "/methodology", "/corrections"].map((path) => ({
    url: new URL(path, origin).href,
  }));
}
