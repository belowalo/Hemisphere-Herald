import { CATEGORIES, type Category, type SignalLabel } from "./types";

const TIME_RANGES = ["24 hours", "3 days", "7 days", "All stories"] as const;
const SIGNAL_FILTERS = ["Very strong", "Strong", "Building", "Early"] as const;
const READER_URL_CHANGED = "herald:reader-url-changed";
const READER_LIBRARY_CHANGED = "herald:reader-library-changed";
const LIBRARY_KEY = "hemisphere-reader-library-v1";
const EMPTY_LIBRARY = '{"saved":[],"followed":[]}';

export type ReaderView = {
  country: string;
  category: "All" | Category;
  signal: "All" | SignalLabel;
  time: (typeof TIME_RANGES)[number];
  search: string;
  language: string;
  order: "signal" | "latest";
};

export type SavedStory = { href: string; headline: string; country: string };
export type FollowedCountry = { id: string; name: string };
export type ReaderLibrary = { saved: SavedStory[]; followed: FollowedCountry[] };

let localFallback: string | undefined;

export function readReaderView(search: string): ReaderView {
  const params = new URLSearchParams(search);
  const category = CATEGORIES.find((value) => value === params.get("topic")) ?? "All";
  const signal = SIGNAL_FILTERS.find((value) => value === params.get("signal")) ?? "All";
  const time = TIME_RANGES.find((value) => value === params.get("time")) ?? "7 days";
  return {
    country: (params.get("country") ?? "").slice(0, 100),
    category,
    signal,
    time,
    search: (params.get("q") ?? "").slice(0, 150),
    language: /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(params.get("lang") ?? "") ? params.get("lang")!.toLowerCase() : "",
    order: params.get("order") === "latest" ? "latest" : "signal",
  };
}

export function readerQuery(view: ReaderView): string {
  const params = new URLSearchParams();
  if (view.country) params.set("country", view.country);
  if (view.category !== "All") params.set("topic", view.category);
  if (view.signal !== "All") params.set("signal", view.signal);
  if (view.time !== "7 days") params.set("time", view.time);
  if (view.search.trim()) params.set("q", view.search.slice(0, 150));
  if (view.language) params.set("lang", view.language);
  if (view.order !== "signal") params.set("order", view.order);
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export function updateReaderView(changes: Partial<ReaderView>, replace = false) {
  const url = new URL(window.location.href);
  const next = readerQuery({ ...readReaderView(url.search), ...changes });
  if (url.search === next) return;
  url.search = next;
  if (replace) window.history.replaceState(window.history.state, "", url);
  else window.history.pushState(window.history.state, "", url);
  window.dispatchEvent(new Event(READER_URL_CHANGED));
}

export const getReaderQuery = () => window.location.search;
export const getInitialReaderQuery = () => "";

export function subscribeReaderQuery(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener(READER_URL_CHANGED, callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener(READER_URL_CHANGED, callback);
  };
}

export function parseReaderLibrary(value: string): ReaderLibrary {
  try {
    const parsed = JSON.parse(value) as Partial<ReaderLibrary>;
    return {
      saved: Array.isArray(parsed.saved) ? parsed.saved.filter((story) => (
        typeof story?.href === "string" && /^\/story\/[\w%/-]+$/u.test(story.href) &&
        typeof story.headline === "string" && typeof story.country === "string"
      )).slice(0, 100) : [],
      followed: Array.isArray(parsed.followed) ? parsed.followed.filter((country) => (
        typeof country?.id === "string" && typeof country.name === "string"
      )).slice(0, 100) : [],
    };
  } catch {
    return { saved: [], followed: [] };
  }
}

export const initialReaderLibrary = () => EMPTY_LIBRARY;

export function getReaderLibrary() {
  try {
    return localFallback ?? window.localStorage.getItem(LIBRARY_KEY) ?? EMPTY_LIBRARY;
  } catch {
    return localFallback ?? EMPTY_LIBRARY;
  }
}

export function updateReaderLibrary(update: (current: ReaderLibrary) => ReaderLibrary) {
  const next = update(parseReaderLibrary(getReaderLibrary()));
  const encoded = JSON.stringify({ saved: next.saved.slice(0, 100), followed: next.followed.slice(0, 100) });
  try {
    window.localStorage.setItem(LIBRARY_KEY, encoded);
    localFallback = undefined;
  } catch {
    localFallback = encoded;
  }
  window.dispatchEvent(new Event(READER_LIBRARY_CHANGED));
}

export function subscribeReaderLibrary(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(READER_LIBRARY_CHANGED, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(READER_LIBRARY_CHANGED, callback);
  };
}
