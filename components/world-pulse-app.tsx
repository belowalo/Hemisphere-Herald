"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  compareEventsBySignalStrength,
  eventsDescribeSameOccurrence,
  mergeCanonicalEvents,
  rankEventsBySignalStrength,
} from "@/lib/live-news";
import {
  biasDistributionForArticles,
  publisherBiasRating,
  showsPublisherPerspective,
} from "@/lib/publisher-bias";
import { countriesMentionedByEvent } from "@/lib/map-links";
import { countryCodeForName } from "@/lib/country-locale";
import { countrySearchTerms } from "@/lib/country-terms";
import { storyHref } from "@/lib/story-links";
import {
  getInitialReaderQuery, getReaderQuery, subscribeReaderQuery, readReaderView,
  updateReaderView, getReaderLibrary, initialReaderLibrary, subscribeReaderLibrary,
  parseReaderLibrary, updateReaderLibrary, type ReaderView,
} from "@/lib/reader-state";
import { describeCountryCoverage } from "@/lib/feed-status";
import {
  CATEGORIES,
  type CountryCoverage,
  type Event,
  type MapCountry,
  type PreparedWorldNewsPayload,
} from "@/lib/types";
import {
  countryPulses,
  defaultCountry,
} from "@/lib/seed-data";
import { categoryColor, scoringWeights } from "@/lib/scoring";
import {
  applyDetectedGeography,
  decodeLiveWorldView,
} from "@/lib/world-snapshot";
import {
  loadWorldGeometry,
  WorldMap,
  type WorldMapProps,
} from "./world-map-maplibre";

const findCountry = (countries: MapCountry[], identifier: string) => {
  const key = identifier.toLocaleLowerCase("en");
  return countries.find((country) => country.mapId === identifier ||
    country.name.toLocaleLowerCase("en") === key || country.iso2?.toLocaleLowerCase("en") === key);
};

const normalizeSearch = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en").trim();

interface FeedState {
  coverage?: CountryCoverage;
  events: Event[];
  updatedAt: string | null;
  provider: string | null;
  loading: boolean;
  error: string | null;
}

const EMPTY_FEED: FeedState = {
  events: [],
  updatedAt: null,
  provider: null,
  loading: false,
  error: null,
};

const EVENT_PAGE_SIZE = 8;
const LIVE_WORLD_REQUEST_TIMEOUT_MS = 8_500;

function buildLiveWorldInBackground(
  bytes: ArrayBuffer,
  countries: MapCountry[],
  latestGeneratedAt: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (typeof Worker === "undefined") {
    return Promise.resolve(decodeLiveWorldView(bytes, countries, latestGeneratedAt));
  }
  return new Promise<PreparedWorldNewsPayload | null>((resolve, reject) => {
    const worker = new Worker(
      new URL("../lib/world-snapshot.worker.ts", import.meta.url),
      { type: "module" },
    );
    const finish = () => {
      window.clearTimeout(deadline);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    const deadline = window.setTimeout(() => {
      finish();
      reject(new Error("Preparing the live world feed timed out."));
    }, LIVE_WORLD_REQUEST_TIMEOUT_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (
      event: MessageEvent<{
        message?: string;
        ok: boolean;
        payload?: PreparedWorldNewsPayload | null;
      }>,
    ) => {
      finish();
      if (event.data.ok) {
        resolve(event.data.payload ?? null);
      } else {
        reject(
          new Error(
            event.data.message ?? "The live world feed could not be prepared.",
          ),
        );
      }
    };
    worker.onerror = () => {
      finish();
      reject(new Error("The live world feed could not be prepared."));
    };
    try {
      worker.postMessage({ bytes, countries, latestGeneratedAt }, [bytes]);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

const countryMetadata = countryPulses.map(
  (country): MapCountry => ({
    ...country,
    events: [],
    topEvent: undefined,
  }),
);
const initialCountry =
  countryMetadata.find((country) => country.iso2 === defaultCountry) ??
  countryMetadata[0];

const formatTime = (value: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));

const formatSignalWindow = (hours: number) => {
  if (!Number.isFinite(hours) || hours <= 0) return "a single report";
  if (hours < 1) {
    const minutes = Math.max(1, Math.round(hours * 60));
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  if (hours < 2) return `${hours.toFixed(1)} hours`;
  if (hours < 24) return `${Math.round(hours)} hours`;
  const days = hours / 24;
  return `${days < 2 ? days.toFixed(1) : Math.round(days)} days`;
};

function publisherUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    // Publisher feeds can contain malformed URLs.
  }
  return undefined;
}

function SignalPill({ event }: { event: Event }) {
  return (
    <span
      className="event-score-label border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em]"
      style={{
        borderColor: `${categoryColor(event.category)}80`,
        color: "var(--ink)",
      }}
    >
      {event.importanceLabel} · {event.importanceScore}
    </span>
  );
}

function EventCard({
  event,
  hasConnections,
  connectionFocused,
  onActivate,
  href,
  saved,
  onSave,
}: {
  event: Event;
  hasConnections: boolean;
  connectionFocused: boolean;
  onActivate: () => void;
  href: string | null;
  saved: boolean;
  onSave: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const showPublisherPerspective = showsPublisherPerspective(event.category);
  const bias = biasDistributionForArticles(event.articles);
  const hasOriginal =
    Boolean(event.originalHeadline) &&
    event.originalHeadline !== event.headline;
  const displayedHeadline =
    showOriginal && event.originalHeadline
      ? event.originalHeadline
      : event.headline;
  const displayedSummary =
    showOriginal && event.originalSummary
      ? event.originalSummary
      : event.summary;
  const normalizeText = (value: string) =>
    value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const normalizedHeadline = normalizeText(displayedHeadline);
  const normalizedSummary = normalizeText(displayedSummary);
  const showSummary = normalizedSummary && normalizedSummary !== normalizedHeadline &&
    !event.articles.some(({ source }) =>
      normalizedSummary === `${normalizedHeadline} ${normalizeText(source.publisherName)}`,
    );

  return (
    <article
      className={`herald-story ${connectionFocused ? "herald-story--active" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="h-2 w-2 rounded-full"
          style={{ background: categoryColor(event.category) }}
          aria-hidden="true"
        />
        <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-[#9ba7b8]">
          {event.category}
        </span>
        <SignalPill event={event} />
        {hasOriginal ? (
          <button
            type="button"
            onClick={() => setShowOriginal((value) => !value)}
            className="rounded-full border border-[var(--line)] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.1em] text-[#c8d2df] transition hover:border-[var(--accent)] hover:text-white"
          >
            {showOriginal
              ? "English"
              : event.originalLanguage
                ? `Original · ${event.originalLanguage.toUpperCase()}`
                : "Original"}
          </button>
        ) : null}
      </div>
      <h3
        dir="auto"
        className="herald-headline"
      >
        {hasConnections ? (
          <button
            type="button"
            className="herald-story-link"
            aria-pressed={connectionFocused}
            aria-label={`${displayedHeadline} — map connections`}
            onClick={onActivate}
          >
            {displayedHeadline}
          </button>
        ) : displayedHeadline}
      </h3>
      {showSummary ? <p dir="auto" className="herald-summary">{displayedSummary}</p> : null}
      {href ? (
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
          <a href={href} className="font-semibold text-[var(--accent)] underline underline-offset-4">Read story</a>
          <button type="button" className="herald-action" aria-pressed={saved}
            aria-label={saved ? `Remove saved story: ${event.headline}` : `Save story: ${event.headline}`}
            onClick={onSave}>
            {saved ? "Saved" : "Save"}
          </button>
        </div>
      ) : null}
      <div className="mt-4 grid grid-cols-3 gap-3">
        <Metric label="Scope" value={event.geographicScope} />
        <Metric label="Updated" value={formatTime(event.lastUpdatedAt)} />
        <Metric
          label="Sources"
          value={
            (event.matchedPublisherCount ??
              event.scoringInput.independentSourceCount) >
            event.articles.length
              ? `${event.articles.length} shown · ${
                  event.matchedPublisherCount ??
                  event.scoringInput.independentSourceCount
                } matched`
              : `${event.articles.length} ${event.articles.length === 1 ? "publisher" : "publishers"}`
          }
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {event.articles.map((article) => {
          const rating = showPublisherPerspective
            ? publisherBiasRating(article.source.publisherName)
            : null;
          const biasBucket = rating?.bucket ?? "unrated";
          const biasClasses = {
            left:
              "border-[#a64b58] bg-[#351a23] text-[#ffc2ca] hover:border-[#e56b78] hover:bg-[#45202b]",
            center:
              "border-[#667386] bg-[#202a38] text-[#f2f5f8] hover:border-[#9ba7b6] hover:bg-[#293546]",
            right:
              "border-[#3f6eaa] bg-[#142b49] text-[#bcd9ff] hover:border-[#6198dc] hover:bg-[#19375d]",
            unrated:
              "border-[var(--line)] bg-[#172131] text-[#bdc7d4] hover:border-[#627087] hover:bg-[#1d2a3d]",
          }[biasBucket];
          const biasDotClasses = {
            left: "bg-[#f06a76]",
            center: "bg-[#edf1f5]",
            right: "bg-[#5e9bea]",
            unrated: "bg-[#758297]",
          }[biasBucket];
          const href = publisherUrl(article.originalUrl);
          if (!href) return null;
          return (
            <a
              key={article.id}
              href={href}
              target="_blank"
              rel="noreferrer"
              dir="auto"
              title={
                !showPublisherPerspective
                  ? `Open ${article.source.publisherName}`
                  : rating
                  ? `Ground News publisher rating: ${rating.label}`
                  : "No Ground News publisher rating mapped"
              }
              aria-label={`Open ${article.source.publisherName} source. ${
                !showPublisherPerspective
                  ? ""
                  : rating
                  ? `Publisher rating: ${rating.label}.`
                  : "Publisher bias unrated."
              }`}
              data-bias={biasBucket}
              className={`inline-flex max-w-full items-center gap-1.5 break-words rounded-md border px-2.5 py-1.5 text-[10px] transition ${biasClasses}`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${biasDotClasses}`}
                aria-hidden="true"
              />
              <span>{article.source.publisherName}</span>
              <span className="opacity-70">
                {showPublisherPerspective
                  ? `${rating?.label ?? "Unrated"} ↗`
                  : "↗"}
              </span>
            </a>
          );
        })}
      </div>
      {showPublisherPerspective ? (
        <div className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-[#aab6c5]">
              Source perspectives
            </span>
            <span className="text-[9px] text-[#718096]">
              {bias.rated} of {bias.total} publishers rated
            </span>
          </div>
          {bias.total ? (
            <>
              <div
                className="mt-2 flex h-2 overflow-hidden rounded-full bg-[#263247]"
                role="img"
                aria-label={`Publisher ratings: ${bias.percentages.left}% left, ${bias.percentages.center}% center, ${bias.percentages.right}% right, ${bias.percentages.unrated}% unrated`}
              >
                <span
                  className="bg-[#e65b64]"
                  style={{ width: `${bias.percentages.left}%` }}
                />
                <span
                  className="bg-[#e7edf4]"
                  style={{ width: `${bias.percentages.center}%` }}
                />
                <span
                  className="bg-[#4f8ee8]"
                  style={{ width: `${bias.percentages.right}%` }}
                />
                <span
                  className="bg-[#566277]"
                  style={{ width: `${bias.percentages.unrated}%` }}
                />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[9px] sm:grid-cols-4">
                <span className="text-[#e8878e]">
                  Left {bias.percentages.left}%
                </span>
                <span className="text-[#d9e0e8] sm:text-center">
                  Center {bias.percentages.center}%
                </span>
                <span className="text-[#78a9ed] sm:text-center">
                  Right {bias.percentages.right}%
                </span>
                <span className="text-right text-[#8491a4]">
                  Unrated {bias.percentages.unrated}%
                </span>
              </div>
            </>
          ) : (
            <p className="mt-2 text-[10px] text-[#77869a]">
              No displayed publisher has a mapped rating.
            </p>
          )}
          <p className="mt-2 text-[9px] leading-4 text-[var(--muted)]">
            Publisher-level lean ratings, not a judgment of any article or
            event. Unrated publishers remain visible and count toward the
            percentages. Ratings snapshot reviewed July 26, 2026; labels use
            Ground News&apos;s U.S.-political reference frame.{" "}
            <a
              href="https://ground.news/rating-system"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--accent)] underline"
            >
              Ground News methodology ↗
            </a>
          </p>
        </div>
      ) : null}
      <button
        type="button"
        className="mt-4 flex w-full items-center justify-between rounded-lg bg-[#182234] px-3 py-2.5 text-left text-xs font-medium text-[#d9e0e9] transition hover:bg-[#1d2a3e]"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        Why this signal?
        <span aria-hidden="true">{expanded ? "−" : "+"}</span>
      </button>
      {expanded ? (
        <div className="mt-2 rounded-lg border border-[#28354a] bg-[#0c1420] p-3">
          <p className="text-xs leading-5 text-[#9eabba]">
            The coverage signal combines corroboration, sustained reporting,
            freshness, and countries named in headlines. A high score describes
            the available reporting and gives no measure of severity or impact.
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-xs text-[var(--muted)]">
            <div>
              <dt>Matched publishers</dt>
              <dd className="font-semibold text-white">{event.scoringInput.independentSourceCount}</dd>
            </div>
            <div>
              <dt>Estimated reporting origins</dt>
              <dd className="font-semibold text-white">
                {event.scoringInput.reportingOriginCount ?? event.scoringInput.independentSourceCount}
              </dd>
            </div>
            <div>
              <dt>Countries mentioned</dt>
              <dd className="font-semibold text-white">{event.scoringInput.mentionedCountryCount ?? "Unavailable"}</dd>
            </div>
            <div>
              <dt>New origins per hour</dt>
              <dd className="font-semibold text-white">
                {event.scoringInput.articlesPerHour.toFixed(2)} over {formatSignalWindow(event.scoringInput.coverageWindowHours)}
              </dd>
            </div>
          </dl>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
            {Object.entries(event.scoringComponents).map(([key, value]) => (
              <div key={key} className="flex justify-between text-[10px]">
                <span className="capitalize text-[var(--muted)]">
                  {key === "geographicReach" ? "Countries mentioned" : key.replace(/([A-Z])/g, " $1")}
                </span>
                <span className="font-mono text-[#d5dde8]">
                  +{value.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </article>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="herald-kicker text-[var(--muted)]">
        {label}
      </div>
      <div className="mt-1 text-[10px] leading-4 text-[#c7d0dc]">{value}</div>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="min-w-0">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="app-control-select h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--panel)] px-2.5 text-[10px] text-[#d6deea]"
        aria-label={label}
      >
        {children}
      </select>
    </label>
  );
}

function RefreshGlyph({ active = false }: { active?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-refresh-icon
      className={`inline-block text-[1.1em] leading-none ${active ? "animate-spin" : ""}`}
    >
      ↻
    </span>
  );
}

function HeraldDialog({ children, labelledBy, onClose, wide = false }: {
  children: ReactNode;
  labelledBy: string;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => {
      if (dialog.close) dialog.close();
      else dialog.open = false;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={wide ? "herald-dialog herald-dialog--news" : "herald-dialog"}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

function MethodologyModal({ onClose }: { onClose: () => void }) {
  return (
    <HeraldDialog labelledBy="methodology-title" onClose={onClose}>
      <section className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent)]">
              How Hemisphere Herald works
            </p>
            <h2
              id="methodology-title"
              className="mt-2 text-2xl font-semibold tracking-[-0.04em]"
            >
              How coverage is scored
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
                className="rounded-full border border-[var(--line)] px-3 py-1.5 text-sm text-[#cad2dd] hover:bg-[var(--panel-2)]"
          >
            Close
          </button>
        </div>
        <p className="mt-5 text-sm leading-6 text-[var(--muted)]">
          Hemisphere Herald groups public headline metadata into developing
          events and estimates the strength of the available reporting on
          a 0–100 scale. The score describes coverage and can change as more
          reporting is found. Severity and human impact are separate questions.
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {[
            [scoringWeights.corroboration, "Estimated reporting origins"],
            [scoringWeights.reportingMomentum, "Sustained reporting momentum"],
            [scoringWeights.freshness, "Freshness over seven days"],
            [scoringWeights.geographicReach, "Countries mentioned in headlines"],
          ].map(([weight, text]) => (
            <div
              key={text}
              className="flex gap-4 rounded-xl border border-[var(--line)] bg-[var(--panel-2)] px-4 py-3"
            >
              <span className="w-10 font-mono text-xs text-[var(--accent)]">
                {Math.round(Number(weight) * 100)}%
              </span>
              <span className="text-xs leading-5 text-[#d0d8e3]">{text}</span>
            </div>
          ))}
        </div>
        <div className="mt-6 space-y-4 text-xs leading-5 text-[var(--muted)]">
          <p>
            Reports enter a country feed only when that country is explicitly
            identified in available headline metadata. A country with no
            current verified match stays neutral; Hemisphere Herald does not invent a
            story to fill the map. Coverage can still be uneven where
            accessible digital reporting is limited.
          </p>
          <p>
            Similar headlines are clustered conservatively, publishers are
            deduplicated by identity, and the live server continuously expands
            leading events with focused topic searches before the world feed is
            delivered. Event summaries are short extracts from available feed
            descriptions rather than generated claims. The globe draws a
            connection only after a story is selected and only
            when at least two countries are explicitly named in that story’s
            headline evidence. Capital markers are geographic reference points,
            not claims that an event occurred in the capital.
          </p>
          <p>
            A publisher contributes at most one origin. Publishers with a shared
            article URL or the same substantial feed excerpt count as one
            origin where the metadata shows the link. Attribution can be
            incomplete, so the origin count is an estimate.
          </p>
          <p>
            Momentum uses new origins per hour and discounts bursts shorter
            than two hours. Publisher prominence and recency help choose the
            displayed links. Freshness uses the newest matched report.
            The countries component counts distinct names or recognized
            aliases in the headline shown on the story card. A mention alone establishes
            no impact or location.
          </p>
          <p>
            Publisher lean labels use a checked Ground News ratings snapshot
            dated July 26, 2026. They describe publications—not individual
            articles or events—and use a U.S.-political reference frame. They
            appear only for politics, economy, conflict and security, and crime
            and justice stories. Unrated publishers remain visible and count
            toward the displayed percentages. Perspective does not determine
            which links make the five-source list; publisher prominence and
            recency do.
          </p>
        </div>
      </section>
    </HeraldDialog>
  );
}

function TopicsModal({ onClose }: { onClose: () => void }) {
  return (
    <HeraldDialog labelledBy="topics-title" onClose={onClose}>
      <section className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent)]">
              Map legend
            </p>
            <h2
              id="topics-title"
              className="mt-2 text-2xl font-semibold tracking-[-0.04em]"
            >
              Topics and map signals
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
                className="rounded-full border border-[var(--line)] px-3 py-1.5 text-sm text-[#cad2dd] hover:bg-[var(--panel-2)]"
          >
            Close
          </button>
        </div>
        <p className="mt-5 text-sm leading-6 text-[var(--muted)]">
          Each country is colored by the topic of its strongest current story.
          Countries without current verified coverage remain neutral.
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {CATEGORIES.map((item) => (
            <div
              key={item}
              className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel-2)] px-4 py-3"
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: categoryColor(item) }}
                aria-hidden="true"
              />
              <span className="text-xs text-[#d0d8e3]">{item}</span>
            </div>
          ))}
          <div className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel-2)] px-4 py-3">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#5a6573]"
              aria-hidden="true"
            />
            <span className="text-xs text-[#d0d8e3]">
              No current coverage
            </span>
          </div>
        </div>
        <div className="mt-5 flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[#101b2a] px-4 py-3">
          <span
            className="h-2 w-7 shrink-0 rounded-[50%] border-t-2 border-[#d8fff7] shadow-[0_0_6px_#73e2cc]"
            aria-hidden="true"
          />
          <span className="text-xs leading-5 text-[var(--muted)]">
            Select a story to see its verified international connections.
          </span>
        </div>
        <details className="mt-4 text-[9px] leading-4 text-[var(--muted)]">
          <summary className="cursor-pointer text-[var(--accent)] underline">
            Satellite and terrain credits
          </summary>
          <p className="mt-2">
            Satellite imagery: Sentinel-2 cloudless by EOX IT Services GmbH
            (contains modified Copernicus Sentinel data 2016), licensed under
            CC BY 4.0. The interactive globe is rendered with MapLibre GL JS.
          </p>
          <p className="mt-2">
            Mapzen terrain data includes ArcticDEM (DigitalGlobe imagery and
            NSF awards 1043681, 1559691, and 1542736); © Commonwealth of
            Australia (Geoscience Australia) 2017; © offene Daten Österreichs
            — DGM Österreich; information licensed under the Open Government
            Licence — Canada; EU-DEM layers produced using Copernicus data and
            EU funding; NOAA global ETOPO1; INEGI Continental relief 2016;
            Copyright 2011 Crown copyright, LINZ and the New Zealand Government;
            © Kartverket; © Environment Agency copyright and/or database right
            2015; and USGS 3DEP, GMTED2010, and SRTM data.
          </p>
          <a
            href="https://cloudless.eox.at/"
            target="_blank"
            rel="noreferrer"
            className="mr-3 text-[var(--accent)] underline"
          >
            Satellite source ↗
          </a>
          <a
            href="https://registry.opendata.aws/terrain-tiles/"
            target="_blank"
            rel="noreferrer"
            className="text-[var(--accent)] underline"
          >
            Source and full attribution ↗
          </a>
        </details>
      </section>
    </HeraldDialog>
  );
}

function NewsModalShell({
  children,
  description,
  eyebrow,
  onClose,
  title,
  titleId,
}: {
  children: ReactNode;
  description: string;
  eyebrow: string;
  onClose: () => void;
  title: string;
  titleId: string;
}) {
  return (
    <HeraldDialog labelledBy={titleId} onClose={onClose} wide>
      <section className="p-4 sm:p-6">
        <header className="herald-dialog-heading relative py-4 pl-4 pr-24">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="herald-action absolute right-3 top-3"
          >
            Close
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span
                className="h-1.5 w-1.5 rounded-full bg-[#ff6874] shadow-[0_0_10px_rgba(255,104,116,0.8)]"
                aria-hidden="true"
              />
              <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#ff7b85]">
                {eyebrow}
              </p>
            </div>
            <h2
              id={titleId}
              className="mt-2 herald-country-title text-white"
            >
              {title}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#92a0b3]">
              {description}
            </p>
          </div>
        </header>
        {children}
      </section>
    </HeraldDialog>
  );
}

function LiveSituationModal({
  events,
  onClose,
}: {
  events: Event[];
  onClose: () => void;
}) {
  const stories = events.slice(0, 12);
  return (
    <NewsModalShell
      titleId="live-situation-title"
      eyebrow="Updated live"
      title="Top Stories"
      description="The twelve strongest current global news signals, with one primary source per story for a fast, uncluttered briefing."
      onClose={onClose}
    >
        {stories.length ? (
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {stories.map((event, index) => {
              const source =
                event.articles.find((article) => article.imageUrl) ??
                event.articles[0];
              const content = (
                <div className="relative z-10 flex min-h-64 flex-col p-5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#8593a6]">
                      Story {String(index + 1).padStart(2, "0")}
                    </span>
                    <span
                      className="event-score-label border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.12em]"
                      style={{
                        borderColor: `${categoryColor(event.category)}70`,
                        color: categoryColor(event.category),
                      }}
                    >
                      {event.importanceLabel} · {event.importanceScore}
                    </span>
                  </div>
                  <div
                    className="mt-5 h-px w-12"
                    style={{ background: categoryColor(event.category) }}
                  />
                  <h3
                    dir="auto"
                    className="mt-4 text-lg font-semibold leading-snug tracking-[-0.025em] text-white"
                  >
                    {event.headline}
                  </h3>
                  <p
                    dir="auto"
                    className="mt-3 line-clamp-3 text-xs leading-5 text-[#a9b4c3]"
                  >
                    {event.summary}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-3 border-t border-white/10 pt-4 font-mono text-[8px] uppercase tracking-[0.12em] text-[#aeb9c8]">
                    <span>{source?.source.publisherName ?? event.category}</span>
                    <span>{formatTime(event.lastUpdatedAt)}</span>
                  </div>
                </div>
              );
              const backdrop = source?.imageUrl ? (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-cover bg-center opacity-45 transition duration-500 group-hover:scale-[1.025] group-hover:opacity-55"
                  style={{ backgroundImage: `url("${source.imageUrl}")` }}
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 opacity-25"
                  style={{
                    background: `radial-gradient(circle at 85% 15%, ${categoryColor(event.category)}, transparent 52%)`,
                  }}
                />
              );
              return source?.originalUrl ? (
                <a
                  key={event.id}
                  href={publisherUrl(source.originalUrl)}
                  target="_blank"
                  rel="noreferrer"
                  className="group relative isolate min-h-64 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--background)] shadow-[0_18px_60px_rgba(0,0,0,0.22)] transition hover:-translate-y-0.5 hover:border-[var(--line)]"
                >
                  {backdrop}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,9,16,0.34),rgba(5,9,16,0.9)_66%,#08101b)]"
                  />
                  {content}
                </a>
              ) : (
                <article
                  key={event.id}
                  className="group relative isolate min-h-64 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--background)]"
                >
                  {backdrop}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,9,16,0.34),rgba(5,9,16,0.9)_66%,#08101b)]"
                  />
                  {content}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-[#34445a] p-12 text-center text-sm text-[var(--muted)]">
            Top stories are still settling. Try again shortly.
          </div>
        )}
    </NewsModalShell>
  );
}

interface LiveVideo {
  id: string;
  title: string;
  channelName: string;
  newsroomName?: string;
  coverageDescription?: string;
  viewerCount: number;
  thumbnailUrl?: string;
  watchUrl: string;
  embedUrl: string;
}

interface LiveVideoState {
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  videos: LiveVideo[];
  selectedVideoId: string;
  generatedAt: string | null;
}

interface CityCameraLocation {
  capital?: string;
  country: MapCountry;
}

const LIVE_DIRECTORY_REFRESH_MS = 90_000;

function formatViewerCount(value: number) {
  return new Intl.NumberFormat("en", {
    notation: value >= 1_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value);
}

function CityCameraModal({
  location,
  onClose,
}: {
  location: CityCameraLocation;
  onClose: () => void;
}) {
  const requestRef = useRef<AbortController | null>(null);
  const [playerVideoId, setPlayerVideoId] = useState("");
  const [coverage, setCoverage] = useState<LiveVideoState>({
    loading: true,
    refreshing: false,
    error: null,
    videos: [],
    selectedVideoId: "",
    generatedAt: null,
  });

  const loadCameras = useCallback(async (initial: boolean) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setCoverage((current) => ({
      ...current,
      loading: initial && !current.videos.length,
      refreshing: !initial || Boolean(current.videos.length),
      error: null,
    }));
    try {
      const query = new URLSearchParams({
        mode: "country-cameras",
        country: location.country.name,
      });
      if (location.capital) query.set("capital", location.capital);
      const response = await fetch(`/api/live-video?${query}`, {
        cache: "no-store",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15_000),
        ]),
      });
      const payload = (await response.json()) as {
        error?: string;
        generatedAt?: string;
        videos?: LiveVideo[];
      };
      if (!response.ok) {
        throw new Error(
          payload.error ?? "Live city cameras could not be checked right now.",
        );
      }
      const videos = payload.videos ?? [];
      setPlayerVideoId((current) =>
        videos.some((video) => video.id === current) ? current : "",
      );
      setCoverage((current) => ({
        loading: false,
        refreshing: false,
        error: null,
        videos,
        selectedVideoId: videos.some(
          (video) => video.id === current.selectedVideoId,
        )
          ? current.selectedVideoId
          : (videos[0]?.id ?? ""),
        generatedAt: payload.generatedAt ?? new Date().toISOString(),
      }));
    } catch (error) {
      if (controller.signal.aborted) return;
      setCoverage((current) => ({
        ...current,
        loading: false,
        refreshing: false,
        error:
          error instanceof Error
            ? error.message
            : "Live city cameras could not be checked right now.",
      }));
    }
  }, [location.capital, location.country.name]);

  useEffect(() => {
    void loadCameras(true);
    const interval = window.setInterval(() => {
      if (!document.hidden) void loadCameras(false);
    }, 120_000);
    return () => {
      window.clearInterval(interval);
      requestRef.current?.abort();
    };
  }, [loadCameras]);

  const selectedVideo =
    coverage.videos.find((video) => video.id === coverage.selectedVideoId) ??
    coverage.videos[0];
  const playerIsActive = selectedVideo?.id === playerVideoId;

  return (
    <HeraldDialog labelledBy="city-camera-title" onClose={onClose}>
      <section className="max-h-[88vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent)]">
              Live city cameras · {location.country.name}
            </p>
            <h2
              id="city-camera-title"
              className="mt-2 text-2xl font-semibold tracking-[-0.04em]"
            >
              See {location.country.name} live
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#9ba8ba]">
              Active public webcams showing streets, skylines, traffic, and
              everyday city views—not news broadcasts.
              {location.capital
                ? ` ${location.capital} is prioritized, followed by other verified cameras in the country.`
                : " Available cameras from across the selected country are included."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
                className="rounded-full border border-[var(--line)] px-3 py-1.5 text-sm text-[#cad2dd] hover:bg-[var(--panel-2)]"
          >
            Close
          </button>
        </div>

        {coverage.loading ? (
          <div
            className="mt-6 grid min-h-80 place-items-center rounded-2xl border border-[var(--line)] bg-[var(--background)]"
            aria-busy="true"
          >
            <div className="text-center">
              <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[var(--line)] border-t-[var(--accent)]" />
              <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--muted)]">
                Checking active cameras in {location.country.name}
              </p>
            </div>
          </div>
        ) : coverage.error && !coverage.videos.length ? (
          <div className="mt-6 grid min-h-72 place-items-center rounded-2xl border border-[#4a3037] bg-[#140c11] px-6 text-center">
            <div>
              <h3 className="text-lg font-semibold text-white">
                Live cameras could not be checked
              </h3>
              <p className="mt-2 text-xs leading-5 text-[#a9999f]">
                {coverage.error}
              </p>
              <button
                type="button"
                onClick={() => void loadCameras(true)}
                className="mt-5 rounded-full border border-[#70414a] px-4 py-2 text-[10px] text-[#f1c1c6] transition hover:bg-[#2a1117]"
              >
                Try again
              </button>
            </div>
          </div>
        ) : !selectedVideo ? (
          <div className="mt-6 grid min-h-72 place-items-center rounded-2xl border border-dashed border-[var(--line)] bg-[var(--background)] px-6 text-center">
            <div className="max-w-lg">
              <div className="mx-auto h-3 w-3 rounded-full bg-[#5d6979]" />
              <h3 className="mt-4 text-xl font-semibold text-white">
                No live cameras are available for {location.country.name}
              </h3>
              <p className="mt-2 text-xs leading-5 text-[var(--muted)]">
                No active public city or webcam stream could be verified right
                now. Hemisphere Herald will check again when you reopen this
                marker.
              </p>
              <button
                type="button"
                onClick={() => void loadCameras(false)}
                className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-4 py-2 text-[10px] text-[#cad2dd] transition hover:bg-[var(--panel-2)]"
              >
                <RefreshGlyph active={coverage.refreshing} />
                Check again
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-6 flex items-center justify-between gap-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#9ba8ba]">
                <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#ff5964] shadow-[0_0_10px_#ff5964]" />
                {coverage.refreshing
                  ? "Checking live cameras"
                  : `${coverage.videos.length} active ${coverage.videos.length === 1 ? "camera" : "cameras"}`}
              </p>
              <button
                type="button"
                onClick={() => void loadCameras(false)}
                disabled={coverage.refreshing}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-4 py-2 text-[10px] text-[#cad2dd] transition hover:bg-[var(--panel-2)] disabled:cursor-wait disabled:opacity-60"
              >
                <RefreshGlyph active={coverage.refreshing} />
                Refresh
              </button>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
              <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-black">
                <div className="aspect-video">
                  {playerIsActive ? (
                    <iframe
                      key={selectedVideo.id}
                      className="h-full w-full"
                      src={selectedVideo.embedUrl}
                      title={`${selectedVideo.channelName}: ${selectedVideo.title}`}
                      allow="autoplay; encrypted-media; picture-in-picture"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPlayerVideoId(selectedVideo.id)}
                      aria-label={`Play ${selectedVideo.title}`}
                      className="group relative h-full w-full overflow-hidden bg-[var(--background)]"
                    >
                      {selectedVideo.thumbnailUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={selectedVideo.thumbnailUrl}
                          alt=""
                          aria-hidden="true"
                          decoding="async"
                          className="absolute inset-0 h-full w-full object-cover opacity-75"
                        />
                      ) : null}
                      <span className="absolute inset-0 bg-black/35" />
                      <span className="absolute inset-0 grid place-items-center">
                        <span className="grid h-16 w-16 place-items-center rounded-full border border-white/40 bg-black/65">
                          <span className="ml-1 h-0 w-0 border-y-[10px] border-l-[16px] border-y-transparent border-l-white" />
                        </span>
                      </span>
                    </button>
                  )}
                </div>
                <div className="border-t border-[#28364a] bg-[var(--background)] p-4">
                  <h3 className="text-sm font-semibold text-white">
                    {selectedVideo.title}
                  </h3>
                  <div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-[#8d9bad]">
                    <span>{selectedVideo.channelName}</span>
                    <a
                      href={selectedVideo.watchUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--accent)] underline"
                    >
                      Open source ↗
                    </a>
                  </div>
                </div>
              </div>
              <div className="max-h-[430px] space-y-2 overflow-y-auto pr-1">
                {coverage.videos.map((video) => (
                  <button
                    key={video.id}
                    type="button"
                    aria-pressed={video.id === selectedVideo.id}
                    onClick={() => {
                      setPlayerVideoId("");
                      setCoverage((current) => ({
                        ...current,
                        selectedVideoId: video.id,
                      }));
                    }}
                    className={`w-full rounded-xl border p-3 text-left transition ${
                      video.id === selectedVideo.id
                        ? "border-[var(--accent)] bg-[var(--accent-surface)]"
                        : "border-[var(--line)] bg-[var(--panel)] hover:border-[var(--line)]"
                    }`}
                  >
                    <span className="line-clamp-2 text-xs font-medium leading-5 text-white">
                      {video.title}
                    </span>
                    <span className="mt-1 block truncate text-[9px] text-[var(--muted)]">
                      {video.channelName}
                      {video.viewerCount
                        ? ` · ${formatViewerCount(video.viewerCount)} watching`
                        : ""}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </section>
    </HeraldDialog>
  );
}

function LiveNewsDirectory() {
  const requestRef = useRef<AbortController | null>(null);
  const [playerVideoId, setPlayerVideoId] = useState("");
  const [coverage, setCoverage] = useState<LiveVideoState>({
    loading: true,
    refreshing: false,
    error: null,
    videos: [],
    selectedVideoId: "",
    generatedAt: null,
  });

  const loadNewsrooms = useCallback(async (initial: boolean) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15_000);
    requestRef.current = controller;
    setCoverage((current) => ({
      ...current,
      loading: initial && !current.videos.length,
      refreshing: !initial || Boolean(current.videos.length),
      error: null,
    }));
    try {
      const response = await fetch("/api/live-video?mode=newsrooms", {
        signal: controller.signal,
      });
      const payload = (await response.json()) as {
        error?: string;
        generatedAt?: string;
        videos?: LiveVideo[];
      };
      if (!response.ok) {
        throw new Error(
          payload.error ?? "Live newsrooms could not be checked right now.",
        );
      }
      const videos = payload.videos ?? [];
      setPlayerVideoId((current) =>
        videos.some((video) => video.id === current) ? current : "",
      );
      setCoverage((current) => ({
        loading: false,
        refreshing: false,
        error: null,
        videos,
        selectedVideoId: videos.some(
          (video) => video.id === current.selectedVideoId,
        )
          ? current.selectedVideoId
          : (videos[0]?.id ?? ""),
        generatedAt: payload.generatedAt ?? new Date().toISOString(),
      }));
    } catch (error) {
      if (controller.signal.aborted && !timedOut) return;
      setCoverage((current) => ({
        ...current,
        loading: false,
        refreshing: false,
        error:
          timedOut
            ? "Live broadcasts took too long to respond. Please try again."
            : error instanceof Error
            ? error.message
            : "Live newsrooms could not be checked right now.",
      }));
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    void loadNewsrooms(true);
    const interval = window.setInterval(() => {
      if (!document.hidden) void loadNewsrooms(false);
    }, LIVE_DIRECTORY_REFRESH_MS);
    const refreshWhenVisible = () => {
      if (!document.hidden) void loadNewsrooms(false);
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      requestRef.current?.abort();
    };
  }, [loadNewsrooms]);

  if (coverage.loading) {
    return (
      <div
        className="mt-6 grid min-h-[420px] place-items-center rounded-2xl border border-[#313d50] bg-[var(--background)]"
        aria-busy="true"
      >
        <div className="text-center">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[var(--line)] border-t-[#ff6874]" />
          <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--muted)]">
            Checking the live newsrooms
          </p>
        </div>
      </div>
    );
  }

  if (coverage.error && !coverage.videos.length) {
    return (
      <div className="mt-6 grid min-h-[360px] place-items-center rounded-2xl border border-[#4a3037] bg-[#140c11] px-6 text-center">
        <div>
          <p className="text-lg font-semibold text-white">
            Live newsrooms could not be checked
          </p>
          <p className="mt-2 text-xs leading-5 text-[#a9999f]">
            {coverage.error}
          </p>
          <button
            type="button"
            onClick={() => void loadNewsrooms(true)}
            className="mt-5 rounded-full border border-[#70414a] px-4 py-2 text-[10px] text-[#f1c1c6] transition hover:bg-[#2a1117]"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!coverage.videos.length) {
    return (
      <div className="mt-6 grid min-h-[360px] place-items-center rounded-2xl border border-[#343f50] bg-[var(--background)] px-6 text-center">
        <div className="max-w-lg">
          <div className="mx-auto h-3 w-3 rounded-full bg-[#5d6979]" />
          <p className="mt-4 text-xl font-semibold text-white">
            No major newsrooms are live right now
          </p>
          <p className="mt-2 text-xs leading-5 text-[var(--muted)]">
            Hemisphere Herald will check again automatically, or you can refresh now.
          </p>
          <button
            type="button"
            onClick={() => void loadNewsrooms(false)}
            className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-4 py-2 text-[10px] text-[#cad2dd] transition hover:bg-[var(--panel-2)]"
          >
            <RefreshGlyph />
            Refresh live directory
          </button>
        </div>
      </div>
    );
  }

  const selectedVideo =
    coverage.videos.find((video) => video.id === coverage.selectedVideoId) ??
    coverage.videos[0];
  const playerIsActive = playerVideoId === selectedVideo.id;
  const updatedAt = coverage.generatedAt
    ? new Date(coverage.generatedAt).toLocaleTimeString("en", {
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite" className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#ff5964] shadow-[0_0_10px_#ff5964]" />
          <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#aab5c4]">
            {coverage.refreshing
              ? "Updating live directory"
              : `${coverage.videos.length} newsrooms live${updatedAt ? ` · Updated ${updatedAt}` : ""}`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadNewsrooms(false)}
          disabled={coverage.refreshing}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--panel)] px-4 py-2 text-xs font-medium text-[#cad2dd] transition hover:border-[var(--line)] hover:bg-[var(--panel-2)] hover:text-white disabled:cursor-wait disabled:opacity-60"
        >
          <RefreshGlyph active={coverage.refreshing} />
          {coverage.refreshing ? "Refreshing" : "Refresh"}
        </button>
      </div>

      {coverage.error ? (
        <p className="mt-3 text-[10px] text-[#c89a9f]" role="status">
          The latest update was delayed. The current directory remains available.
        </p>
      ) : null}

      <div className="relative mt-4 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_390px]">
        <div className="self-start overflow-hidden rounded-2xl border border-[var(--line)] bg-black shadow-[0_18px_60px_rgba(0,0,0,0.3)]">
          <div className="aspect-video">
            {playerIsActive ? (
              <iframe
                key={selectedVideo.id}
                className="h-full w-full"
                src={selectedVideo.embedUrl}
                title={`${selectedVideo.newsroomName ?? selectedVideo.channelName}: ${selectedVideo.title}`}
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            ) : (
              <button
                type="button"
                aria-label={`Play ${selectedVideo.newsroomName ?? selectedVideo.channelName} live broadcast`}
                onClick={() => setPlayerVideoId(selectedVideo.id)}
                className="group relative h-full w-full overflow-hidden bg-[var(--background)] text-white"
              >
                {selectedVideo.thumbnailUrl ? (
                  // The live directory provides already-sized remote thumbnails; native
                  // asynchronous decoding avoids an image proxy round trip before playback.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    aria-hidden="true"
                    alt=""
                    src={selectedVideo.thumbnailUrl}
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover opacity-70 transition duration-300 group-hover:scale-[1.015] group-hover:opacity-80"
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className="absolute inset-0 bg-[linear-gradient(rgba(2,6,12,0.18),rgba(2,6,12,0.62))]"
                />
                <span className="absolute inset-0 grid place-items-center">
                  <span className="grid h-16 w-16 place-items-center rounded-full border border-white/35 bg-black/65 shadow-[0_12px_35px_rgba(0,0,0,0.45)] transition group-hover:scale-105 group-hover:border-white/60 group-hover:bg-black/75">
                    <span
                      aria-hidden="true"
                      className="ml-1 block h-0 w-0 border-y-[10px] border-l-[16px] border-y-transparent border-l-white"
                    />
                  </span>
                </span>
                <span className="absolute inset-x-0 bottom-5 text-center font-mono text-[9px] font-semibold uppercase tracking-[0.16em] text-white/90">
                  Play live broadcast
                </span>
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] bg-[#0a101a] px-4 py-3">
            <div className="min-w-0">
              <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#ff7480]">
                Top live coverage
              </div>
              <div className="mt-1 truncate text-sm font-semibold text-white">
                {selectedVideo.newsroomName ?? selectedVideo.channelName}
              </div>
              <div className="mt-1 line-clamp-2 text-[10px] leading-4 text-[var(--muted)]">
                {selectedVideo.title}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[#ff7a84]">
                {selectedVideo.viewerCount
                  ? `${formatViewerCount(selectedVideo.viewerCount)} watching`
                  : "Live"}
              </span>
              <a
                href={selectedVideo.watchUrl}
                target="_blank"
                rel="noreferrer"
                className="app-control-link rounded-full border border-[var(--line)] px-3 py-2 text-[10px] text-[#cad2dd] transition hover:bg-[var(--panel-2)]"
              >
                Open feed
              </a>
            </div>
          </div>
        </div>

        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--background)] p-4 shadow-[0_18px_60px_rgba(0,0,0,0.18)] xl:absolute xl:inset-y-0 xl:right-0 xl:w-[390px]">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#718197]">
                Across the newsrooms
              </p>
              <p className="mt-1 text-[10px] text-[#647287]">
                What leading channels are covering now
              </p>
            </div>
            <span className="font-mono text-[8px] uppercase text-[#ff7480]">
              Live
            </span>
          </div>
          <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 max-xl:max-h-[620px]">
            {coverage.videos.map((video) => (
              <button
                type="button"
                key={video.id}
                aria-label={`Watch ${video.newsroomName ?? video.channelName}: ${video.title}`}
                aria-pressed={video.id === selectedVideo.id}
                onClick={() => {
                  setPlayerVideoId(video.id);
                  setCoverage((current) => ({
                    ...current,
                    selectedVideoId: video.id,
                  }));
                }}
                className={`source-button w-full overflow-hidden rounded-xl border text-left transition ${
                  video.id === selectedVideo.id
                    ? "border-[#b94552] bg-[#32151d] text-white"
                    : "border-[#253247] bg-[var(--panel)] text-[#b8c2cf] hover:border-[#4b5c73]"
                }`}
              >
                {video.thumbnailUrl ? (
                  <div className="relative h-16 w-full overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      alt=""
                      aria-hidden="true"
                      src={video.thumbnailUrl}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover opacity-65"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 bg-[linear-gradient(90deg,rgba(7,12,20,0.08),rgba(7,12,20,0.72))]"
                    />
                  </div>
                ) : null}
                <div className="px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">
                      {video.newsroomName ?? video.channelName}
                    </span>
                    <span className="shrink-0 font-mono text-[8px] uppercase text-[#ff7a84]">
                      {video.viewerCount
                        ? `${formatViewerCount(video.viewerCount)} watching`
                        : "Live"}
                    </span>
                  </div>
                  <span className="mt-1 line-clamp-2 block text-[10px] leading-4 text-[#8f9caf]">
                    {video.title}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </aside>
      </div>
    </>
  );
}

function LiveNewsModal({ onClose }: { onClose: () => void }) {
  return (
    <NewsModalShell
      titleId="live-news-title"
      eyebrow="Active broadcasts"
      title="Live Broadcasts"
      description="See what leading international newsrooms are broadcasting now. Choose any active channel without leaving the live desk."
      onClose={onClose}
    >
      <LiveNewsDirectory />
    </NewsModalShell>
  );
}

const HEADLINE_SCROLL_PIXELS_PER_SECOND = 9;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function headlineMotionPreference() {
  // Start on each opening, unless the visitor prefers reduced motion.
  return !window.matchMedia?.(REDUCED_MOTION_QUERY)?.matches;
}

function subscribeToHeadlineMotion(callback: () => void) {
  const systemMotion = window.matchMedia?.(REDUCED_MOTION_QUERY);
  systemMotion?.addEventListener("change", callback);
  return () => {
    systemMotion?.removeEventListener("change", callback);
  };
}

function initialHeadlineMotion() {
  return true;
}

export function BreakingNewsBar({ events, pending }: { events: Event[]; pending: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const firstList = useRef<HTMLUListElement>(null);
  const drag = useRef<{ id: number; startX: number; startScroll: number } | null>(null);
  const suppressClick = useRef(false);
  const [chosenMotion, setChosenMotion] = useState<boolean | null>(null);
  const [copyCount, setCopyCount] = useState(1);
  const preferredMotion = useSyncExternalStore(
    subscribeToHeadlineMotion,
    headlineMotionPreference,
    initialHeadlineMotion,
  );
  const playing = chosenMotion ?? preferredMotion;
  const toggleMotion = () => {
    setChosenMotion(!playing);
  };
  const hasHeadlines = events.length > 0;

  useEffect(() => {
    const element = viewport.current;
    const list = firstList.current;
    if (!playing || !hasHeadlines || !element || !list) return;

    let loopWidth = 0;
    let viewportWidth = 0;
    let frame = 0;
    let previousTime = 0;
    let position = element.scrollLeft;
    let lastApplied = position;

    const tick = (time: number) => {
      const elapsed = previousTime ? Math.min(time - previousTime, 50) : 0;
      previousTime = time;
      if (element.scrollLeft !== lastApplied) position = element.scrollLeft;
      if (loopWidth > 0 && !drag.current && !element.matches(":focus-visible, :has(:focus-visible)")) {
        position = (position + elapsed * HEADLINE_SCROLL_PIXELS_PER_SECOND / 1000) % loopWidth;
        element.scrollLeft = position;
      }
      lastApplied = element.scrollLeft;
      frame = window.requestAnimationFrame(tick);
    };
    const resize = () => {
      loopWidth = list.offsetWidth;
      viewportWidth = element.clientWidth;
      // Fill the viewport plus one complete loop, even on very wide screens.
      setCopyCount(loopWidth > 0 ? Math.max(1, Math.ceil(viewportWidth / loopWidth)) : 1);
      const shouldMove = loopWidth > 0;
      if (!shouldMove && frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
        previousTime = 0;
      } else if (shouldMove && !frame) {
        frame = window.requestAnimationFrame(tick);
      }
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(element);
    observer?.observe(list);
    window.addEventListener("resize", resize);
    resize();
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [hasHeadlines, playing]);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    drag.current = {
      id: event.pointerId,
      startX: event.clientX,
      startScroll: event.currentTarget.scrollLeft,
    };
  };
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const distance = active.startX - event.clientX;
    if (!suppressClick.current && Math.abs(distance) < 5) return;
    const element = event.currentTarget;
    if (!suppressClick.current) {
      element.setPointerCapture(event.pointerId);
      element.dataset.dragging = "true";
      suppressClick.current = true;
    }
    const next = active.startScroll + distance;
    const width = firstList.current?.offsetWidth ?? 0;
    if (width > 0) {
      element.scrollLeft = ((next % width) + width) % width;
    } else {
      element.scrollLeft = next;
    }
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
  };
  const renderHeadlines = (copy = false) => events.slice(0, 6).map((event) => {
    const href = publisherUrl(event.articles[0]?.originalUrl);
    return (
      <li key={event.id} className="herald-briefing-headline" dir="auto">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            title={event.headline}
            tabIndex={copy ? -1 : undefined}
            draggable={false}
          >
            {event.headline}
          </a>
        ) : event.headline}
      </li>
    );
  });

  return (
    <section className="herald-briefing" aria-label="Latest headlines">
      <span className="herald-kicker">Latest</span>
      <div
        ref={viewport}
        className="herald-briefing-viewport"
        role="group"
        aria-label="Headline ticker"
        tabIndex={hasHeadlines ? 0 : undefined}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerLeave={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) endDrag(event);
        }}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) endDrag(event);
        }}
        onPointerCancel={endDrag}
        onClickCapture={(event) => {
          if (event.detail > 0 && suppressClick.current) {
            event.preventDefault();
            event.stopPropagation();
            suppressClick.current = false;
          }
        }}
      >
        <div className="herald-briefing-track">
          <ul ref={firstList}>
            {hasHeadlines ? renderHeadlines() : (
              <li>{pending ? "Loading headlines…" : "No latest headlines available"}</li>
            )}
          </ul>
          {hasHeadlines ? Array.from({ length: copyCount }, (_, index) => (
            <ul key={index} className="herald-briefing-copy" aria-hidden="true">{renderHeadlines(true)}</ul>
          )) : null}
        </div>
      </div>
      {hasHeadlines ? (
        <button
          className="herald-briefing-toggle"
          type="button"
          aria-label={playing ? "Pause headline ticker" : "Play headline ticker"}
          onClick={toggleMotion}
        >
          {playing ? "Pause" : "Play"}
        </button>
      ) : null}
    </section>
  );
}

interface HemisphereHeraldAppProps {
  MapComponent?: ComponentType<WorldMapProps>;
  liveUpdates?: boolean;
  liveWorldUrl?: string;
}

export function HemisphereHeraldApp({
  MapComponent = WorldMap,
  liveUpdates = true,
  liveWorldUrl = "/api/live-news?scope=world-live",
}: HemisphereHeraldAppProps = {}) {
  const [initialWorld, setInitialWorld] =
    useState<PreparedWorldNewsPayload>();
  const [initialWorldDecodeFailed, setInitialWorldDecodeFailed] =
    useState(false);
  const query = useSyncExternalStore(subscribeReaderQuery, getReaderQuery, getInitialReaderQuery);
  const { country: countryQuery, category, signal: signalStrength, time: timeRange, search, order, language } = readReaderView(query);
  const libraryJson = useSyncExternalStore(subscribeReaderLibrary, getReaderLibrary, initialReaderLibrary);
  const library = useMemo(() => parseReaderLibrary(libraryJson), [libraryJson]);
  const [countryDirectory, setCountryDirectory] =
    useState<MapCountry[]>(countryMetadata);
  const [countryDirectoryReady, setCountryDirectoryReady] = useState(false);
  const [fullGlobalFeed, setFullGlobalFeed] = useState<FeedState>(
    initialWorld?.globalFeed ?? EMPTY_FEED,
  );
  const [fullCountryFeeds, setFullCountryFeeds] = useState<Record<string, FeedState>>(
    initialWorld?.countryFeeds ?? {},
  );
  const [compactView, setCompactView] = useState<{ country: string; world: PreparedWorldNewsPayload }>();
  const [worldScanSettled, setWorldScanSettled] = useState(
    !liveUpdates || Boolean(initialWorld),
  );
  const [feedAttempt, setFeedAttempt] = useState(0);
  const [feedRefreshFailed, setFeedRefreshFailed] = useState(false);
  const [lastFeedRequest, setLastFeedRequest] = useState(0);
  const [globalFeedReady, setGlobalFeedReady] = useState(
    !liveUpdates || Boolean(initialWorld),
  );
  const [globeError, setGlobeError] = useState<string | null>(null);
  const [globeAttempt, setGlobeAttempt] = useState(0);
  const [globalView, setGlobalView] = useState(false);
  const [connectionEventId, setConnectionEventId] = useState<string | null>(
    null,
  );
  const [readerPanel, setReaderPanel] = useState<"saved" | "following" | null>(null);
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const countryPickerTrigger = useRef<HTMLButtonElement>(null);
  const countryPickerSearch = useRef<HTMLInputElement>(null);
  const [shareLink, setShareLink] = useState("");
  const [shareCopied, setShareCopied] = useState(false);
  const [showMethodology, setShowMethodology] = useState(false);
  const [showTopics, setShowTopics] = useState(false);
  const [showNewsPanel, setShowNewsPanel] = useState(true);
  const [showLiveSituation, setShowLiveSituation] = useState(false);
  const [showLiveNews, setShowLiveNews] = useState(false);
  const [cityCameraLocation, setCityCameraLocation] =
    useState<CityCameraLocation | null>(null);
  const [visibleEventLimit, setVisibleEventLimit] = useState(
    EVENT_PAGE_SIZE,
  );

  useEffect(() => {
    if (!liveUpdates || !countryDirectoryReady) {
      return;
    }
    let cancelled = false;
    let loaded = false;
    let inFlight = false;
    let latestGeneratedAt = "";
    const controller = new AbortController();
    const loadLiveWorld = async () => {
      if (cancelled || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const response = await fetch(liveWorldUrl, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(LIVE_WORLD_REQUEST_TIMEOUT_MS),
          ]),
        });
        if (!response.ok) throw new Error("The live world feed is unavailable.");
        const world = await buildLiveWorldInBackground(
          await response.arrayBuffer(),
          countryDirectory,
          latestGeneratedAt,
          controller.signal,
        );
        if (cancelled) return;
        loaded = true;
        setFeedRefreshFailed(false);
        if (world) {
          latestGeneratedAt = world.generatedAt;
          setInitialWorld(world);
          setFullGlobalFeed(world.globalFeed);
          setFullCountryFeeds(world.countryFeeds);
          setGlobalFeedReady(true);
          setWorldScanSettled(true);
          setInitialWorldDecodeFailed(false);
        }
      } catch {
        if (!cancelled) {
          if (loaded) setFeedRefreshFailed(true);
          else setInitialWorldDecodeFailed(true);
        }
      } finally {
        if (!cancelled) setLastFeedRequest(Date.now());
        inFlight = false;
      }
    };
    void loadLiveWorld();
    const interval = window.setInterval(() => {
      void loadLiveWorld();
    }, 60_000);
    const refreshWhenVisible = () => {
      if (!document.hidden) void loadLiveWorld();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [
    countryDirectory,
    countryDirectoryReady,
    feedAttempt,
    liveUpdates,
    liveWorldUrl,
  ]);

  useEffect(() => {
    if (!liveUpdates || countryDirectoryReady) return;
    let cancelled = false;
    const metadataById = new Map(
      countryMetadata.map((country) => [country.mapId, country]),
    );
    const normalizeDirectory = (
      entries: Array<{ mapId: string; name: string; iso2?: string }>,
    ) =>
      entries.flatMap((entry) => {
        const mapId = String(entry.mapId ?? "");
        const name = entry.name?.trim();
        if (!mapId || !name) return [];
        return [
          metadataById.get(mapId) ?? {
            mapId,
            name,
            iso2: entry.iso2 ?? countryCodeForName(name) ?? undefined,
            events: [],
          },
        ];
      });
    const loadDirectory = async () => {
      if (MapComponent === WorldMap) {
        try {
          const response = await fetch("/api/world-directory", {
            signal: AbortSignal.timeout(LIVE_WORLD_REQUEST_TIMEOUT_MS),
          });
          if (!response.ok) throw new Error("World directory is unavailable.");
          const payload = (await response.json()) as {
            countries?: Array<{ mapId: string; name: string; iso2?: string }>;
          };
          const directory = normalizeDirectory(payload.countries ?? []);
          if (!directory.length) throw new Error("World directory is empty.");
          return directory;
        } catch {
          // The bundled geometry is the same immutable country directory.
        }
      }
      const geojson = (await loadWorldGeometry({
        fresh: MapComponent !== WorldMap,
      })) as {
        features?: Array<{
          id?: string | number;
          properties?: { name?: string };
        }>;
      };
      return normalizeDirectory(
        (geojson.features ?? []).map((feature) => ({
          mapId: String(feature.id ?? ""),
          name: feature.properties?.name ?? "",
        })),
      );
    };
    void loadDirectory()
      .then((directory) => {
        if (cancelled) return;
        setCountryDirectory(directory);
        setCountryDirectoryReady(true);
      })
      .catch(() => {
        if (!cancelled) setInitialWorldDecodeFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [MapComponent, countryDirectoryReady, feedAttempt, liveUpdates]);

  const requestedCountry = findCountry(countryDirectory, countryQuery) ??
    findCountry(countryDirectory, initialCountry.mapId) ?? initialCountry;
  const compactCountryName = requestedCountry.name;
  const compactMapId = requestedCountry.mapId;
  const compactIso2 = requestedCountry.iso2;
  useEffect(() => {
    if (!liveUpdates || globalFeedReady || MapComponent !== WorldMap ||
        liveWorldUrl !== "/api/live-news?scope=world-live") return;
    const controller = new AbortController();
    const url = new URLSearchParams({ scope: "country-live", country: compactCountryName });
    void (async () => {
      try {
        const response = await fetch(`/api/live-news?${url}`, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
        });
        if (!response.ok) return;
        const world = decodeLiveWorldView(await response.arrayBuffer(), [{ name: compactCountryName, mapId: compactMapId, iso2: compactIso2, events: [] }], "");
        if (world && !controller.signal.aborted) setCompactView({ country: compactCountryName, world });
      } catch {
        // Older collectors and slow compact requests fall back to the complete index.
      }
    })();
    return () => controller.abort();
  }, [MapComponent, compactCountryName, compactMapId, compactIso2, globalFeedReady, liveUpdates, liveWorldUrl]);

  const activeCompactView = !globalFeedReady && compactView?.country === compactCountryName ? compactView.world : null;
  const countryFeeds = activeCompactView?.countryFeeds ?? fullCountryFeeds;
  const globalFeed = activeCompactView?.globalFeed ?? fullGlobalFeed;
  const mapCountries = useMemo(
    () =>
      countryDirectory.map((country): MapCountry => {
        const signalFeed = countryFeeds[country.name];
        if (signalFeed) {
          return {
            ...country,
            events: signalFeed.events,
            topEvent: signalFeed.events[0],
            signalReady: true,
          };
        }
        return {
          ...country,
          events: [],
          topEvent: undefined,
          signalReady: false,
        };
      }),
    [countryDirectory, countryFeeds],
  );
  const activeCountry = findCountry(mapCountries, countryQuery) ??
    findCountry(mapCountries, initialCountry.mapId) ?? initialCountry;
  const fullCountryFeed = countryFeeds[activeCountry.name];
  const fallbackCountryFeed: FeedState = {
    events: activeCountry.events,
    updatedAt: globalFeed.updatedAt,
    provider: globalFeed.provider,
    loading: false,
    error: null,
  };
  const resolvedCountryFeed =
    fullCountryFeed && activeCountry.signalReady
      ? { ...fullCountryFeed, events: activeCountry.events }
      : fullCountryFeed ?? fallbackCountryFeed;
  const activeFeed = globalView ? globalFeed : resolvedCountryFeed;
  const coverageStatus = describeCountryCoverage({
    coverage: fullCountryFeed?.coverage,
    lastSuccessfulScan: fullCountryFeed?.updatedAt,
    now: lastFeedRequest,
    refreshFailed: feedRefreshFailed,
  });

  const geocodedGlobalEvents = useMemo(
    () =>
      globalFeed.events.map((event) =>
        applyDetectedGeography(event, countryDirectory),
      ),
    [countryDirectory, globalFeed.events],
  );
  const canonicalEvents = useMemo(() => {
    if (!globalView) return activeFeed.events;

    const registry: Event[] = [];
    const addEvents = (
      events: Event[],
      anchorCountry?: MapCountry,
      assumeDistinct = false,
    ) => {
      for (const event of events) {
        const prepared = applyDetectedGeography(
          event,
          mapCountries,
          anchorCountry,
        );
        if (assumeDistinct) {
          registry.push(prepared);
          continue;
        }
        const canonicalIndex = registry.findIndex(
          (canonicalEvent) =>
            canonicalEvent.id === prepared.id ||
            eventsDescribeSameOccurrence(canonicalEvent, prepared),
        );
        if (canonicalIndex >= 0) {
          registry[canonicalIndex] = mergeCanonicalEvents(
            registry[canonicalIndex],
            prepared,
          );
        } else {
          registry.push(prepared);
        }
      }
    };

    // The global feed is already occurrence-clustered by buildLiveEvents.
    // Seed the registry directly, then merge the matching preloaded country
    // record so every view uses the same sources, geography, and score.
    registry.push(...geocodedGlobalEvents);
    const globalEventCount = registry.length;
    for (let index = 0; index < globalEventCount; index += 1) {
      const globalEvent = registry[index];
      const affected = new Set(globalEvent.affectedCountries);
      for (const country of mapCountries) {
        const identifier = country.iso2 ?? country.name;
        if (
          !affected.has(identifier) &&
          !affected.has(country.name)
        ) {
          continue;
        }
        for (const countryEvent of country.events) {
          if (
            globalEvent.id === countryEvent.id ||
            eventsDescribeSameOccurrence(globalEvent, countryEvent)
          ) {
            registry[index] = mergeCanonicalEvents(
              registry[index],
              countryEvent,
            );
          }
        }
      }
    }
    for (const [countryName, feed] of Object.entries(countryFeeds)) {
      addEvents(
        feed.events,
        mapCountries.find((country) => country.name === countryName),
      );
    }
    return registry;
  }, [
    activeFeed.events,
    countryFeeds,
    geocodedGlobalEvents,
    globalView,
    mapCountries,
  ]);
  const baseEvents = useMemo(
    () => {
      if (!globalView) return activeFeed.events;
      const canonicalById = new Map(
        canonicalEvents.map((event) => [event.id, event]),
      );
      const canonicalized = activeFeed.events.map((event) => {
        const prepared = applyDetectedGeography(
          event,
          mapCountries,
          globalView ? undefined : activeCountry,
        );
        return (
          canonicalById.get(prepared.id) ??
          canonicalEvents.find((canonicalEvent) =>
            eventsDescribeSameOccurrence(canonicalEvent, prepared),
          ) ??
          prepared
        );
      });
      const seenEventIds = new Set<string>();
      return canonicalized.filter((event) => {
        if (seenEventIds.has(event.id)) return false;
        seenEventIds.add(event.id);
        return true;
      });
    },
    [
      activeCountry,
      activeFeed.events,
      canonicalEvents,
      globalView,
      mapCountries,
    ],
  );
  const expandedEvents = useMemo(
    () => order === "latest"
      ? [...baseEvents].sort((left, right) => Date.parse(right.lastUpdatedAt) - Date.parse(left.lastUpdatedAt))
      : rankEventsBySignalStrength(baseEvents),
    [baseEvents, order],
  );
  const availableLanguages = useMemo(() => [...new Set(expandedEvents.flatMap((event) =>
    [event.originalLanguage, ...event.articles.map((article) => article.originalLanguage)]
      .filter((code): code is string => Boolean(code && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(code))).map((code) => code.toLowerCase()),
  ))].sort(), [expandedEvents]);
  const filteredEvents = useMemo(() => {
    const limitHours =
      timeRange === "24 hours"
        ? 24
        : timeRange === "3 days"
          ? 72
          : timeRange === "7 days"
            ? 168
            : Number.POSITIVE_INFINITY;
    const reference = Date.parse(initialWorld?.generatedAt ?? activeCompactView?.generatedAt ?? "") || 0;
    const query = normalizeSearch(search);
    return expandedEvents.filter((event) => {
      const matchesCategory = category === "All" || event.category === category;
      const matchesSignal =
        signalStrength === "All" || event.importanceLabel === signalStrength;
      const matchesTime =
        !Number.isFinite(limitHours) ||
        reference - Date.parse(event.lastUpdatedAt) <=
          limitHours * 3_600_000;
      const matchesSearch =
        !query ||
        normalizeSearch([event.headline, event.summary, event.category, ...event.articles.map(
          (article) => article.source.publisherName,
        )].join(" ")).includes(query);
      const matchesLanguage = !language || [event.originalLanguage, ...event.articles.map((article) => article.originalLanguage)]
        .some((code) => code?.toLowerCase() === language);
      return matchesCategory && matchesSignal && matchesTime && matchesSearch && matchesLanguage;
    });
  }, [activeCompactView, category, expandedEvents, initialWorld, language, search, signalStrength, timeRange]);
  const focusedConnectionEvent = filteredEvents.find(
    (event) => event.id === connectionEventId,
  );
  const visibleStories = useMemo(
    () => filteredEvents.slice(0, visibleEventLimit).map((event) => ({
      event,
      hasConnections: countriesMentionedByEvent(event, mapCountries).length > 1,
    })),
    [filteredEvents, mapCountries, visibleEventLimit],
  );
  const mapLinkEvents = useMemo(
    () => focusedConnectionEvent ? [focusedConnectionEvent] : [],
    [focusedConnectionEvent],
  );
  const markGlobeReady = () => setGlobeError(null);
  const breakingEvents = useMemo(() => {
    const candidates = globalFeed.events.length
      ? globalFeed.events
      : mapCountries.flatMap((country) => country.topEvent ?? []);
    const seen = new Set<string>();
    return [...candidates]
      .sort(
        (left, right) =>
          Date.parse(right.lastUpdatedAt) - Date.parse(left.lastUpdatedAt) ||
          right.importanceScore - left.importanceScore,
      )
      .filter((event) => {
        if (seen.has(event.id)) return false;
        seen.add(event.id);
        return true;
      })
      .slice(0, 10);
  }, [globalFeed.events, mapCountries]);
  const situationEvents = useMemo(
    () =>
      [...globalFeed.events]
        .sort(compareEventsBySignalStrength)
        .slice(0, 12),
    [globalFeed.events],
  );

  const handleSelect = (country: MapCountry) => {
    const resolvedCountry =
      mapCountries.find(
        (candidate) =>
          candidate.mapId === country.mapId ||
          candidate.name === country.name,
      ) ?? country;
    setShowNewsPanel(true);
    updateReaderView({ country: resolvedCountry.mapId, category: "All", signal: "All", time: "7 days", search: "", language: "" });
    setGlobalView(false);
    setVisibleEventLimit(EVENT_PAGE_SIZE);
    setConnectionEventId(null);

  };
  const handleEventActivate = (event: Event) => {
    setConnectionEventId((current) => current === event.id ? null : event.id);
  };
  const hasActiveFilters =
    category !== "All" ||
    signalStrength !== "All" ||
    timeRange !== "7 days" ||
    search.trim().length > 0 || Boolean(language);
  const noRecentEvents =
    baseEvents.length > 0 &&
    filteredEvents.length === 0 &&
    !hasActiveFilters;
  const dataReady =
    !liveUpdates ||
    (countryDirectoryReady &&
      worldScanSettled &&
      globalFeedReady);
  const startupFailed =
    liveUpdates &&
    !dataReady &&
    initialWorldDecodeFailed;
  const initialWorldReady = dataReady;
  const readerReady = initialWorldReady || Boolean(activeCompactView);
  const countryOptions = useMemo(
    () => [...countryDirectory].sort((left, right) => left.name.localeCompare(right.name)),
    [countryDirectory],
  );
  const worldIndexComplete =
    !liveUpdates || worldScanSettled;
  const worldStatusLabel = worldIndexComplete ? "Live" : "Preparing the world";
  const countryMatches = useMemo(() => {
    const search = normalizeSearch(countrySearch);
    return countryOptions.filter((country) => !search ||
      normalizeSearch([country.name, country.iso2, ...countrySearchTerms(country.name)].join(" ")).includes(search));
  }, [countryOptions, countrySearch]);
  const followingStories = useMemo(() => {
    if (readerPanel !== "following") return [];
    const followed = new Set(library.followed.map((country) => country.id));
    const seen = new Set<string>();
    return mapCountries.filter((country) => followed.has(country.mapId)).flatMap((country) =>
      country.events.flatMap((event) => {
        const href = storyHref(event, country.name);
        if (!href || seen.has(event.id)) return [];
        seen.add(event.id);
        return [{ event, country: country.name, href }];
      }),
    ).sort((left, right) => Date.parse(right.event.lastUpdatedAt) - Date.parse(left.event.lastUpdatedAt)).slice(0, 12);
  }, [library.followed, mapCountries, readerPanel]);
  const closeCountryPicker = (restoreFocus = false) => {
    setCountryPickerOpen(false);
    if (restoreFocus) countryPickerTrigger.current?.focus();
  };
  const followingCountry = library.followed.some((country) => country.id === activeCountry.mapId);
  const toggleCountryFollow = () => {
    updateReaderLibrary((current) => ({
      ...current,
      followed: current.followed.some((country) => country.id === activeCountry.mapId)
        ? current.followed.filter((country) => country.id !== activeCountry.mapId)
        : [{ id: activeCountry.mapId, name: activeCountry.name }, ...current.followed],
    }));
  };
  const toggleSaved = (href: string | null, event: Event) => {
    if (!href) return;
    updateReaderLibrary((current) => ({
      ...current,
      saved: current.saved.some((story) => story.href === href)
        ? current.saved.filter((story) => story.href !== href)
        : [{ href, headline: event.headline, country: activeCountry.name }, ...current.saved],
    }));
  };
  const shareCurrentView = () => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("country")) url.searchParams.set("country", activeCountry.mapId);
    setShareCopied(false);
    setShareLink(url.href);
  };


  return (
    <main className="herald-app" data-hemisphere-herald-ready={initialWorldReady} data-worldpulse-ready={initialWorldReady}>
      <header className="herald-masthead">
        <h1>Hemisphere <span>Herald</span></h1>
        <nav aria-label="Main navigation">
          <button type="button" className="herald-action" onClick={() => setReaderPanel("saved")}>Saved</button>
          <button type="button" className="herald-action" onClick={() => setShowLiveSituation(true)}>
            Top Stories
          </button>
          <button type="button" className="herald-action" onClick={() => setShowLiveNews(true)}>
            <span className="herald-live-mark" aria-hidden="true" />
            Live Broadcasts
          </button>
          <button type="button" className="herald-action" onClick={() => setShowMethodology(true)}>
            Methodology
          </button>
        </nav>
      </header>
      <BreakingNewsBar events={breakingEvents} pending={!initialWorldReady && !startupFailed} />

      <div className="country-news-layout" data-panel-open={showNewsPanel}>
        <section className="herald-map-region" aria-label="World globe">
          <MapComponent
            key={globeAttempt}
            countries={mapCountries}
            selectedMapId={globalView ? null : activeCountry.mapId}
            onSelect={handleSelect}
            onReady={markGlobeReady}
            onError={setGlobeError}
            readyForDisplay={true}
            linkEvents={mapLinkEvents}
            statusLabel={worldStatusLabel}
          />
          {globeError ? (
            <div className="herald-map-fallback" role="status">
              <h2>Globe unavailable</h2>
              <p>Choose a country to read its news while the globe is offline.</p>
              <button type="button" className="herald-action" onClick={() => {
                setGlobeError(null);
                setGlobeAttempt((current) => current + 1);
              }}>
                Retry globe
              </button>
            </div>
          ) : null}
          <div className="herald-map-tools"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) closeCountryPicker();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && countryPickerOpen) {
                event.preventDefault();
                closeCountryPicker(true);
              }
            }}>
            <button type="button" className="herald-action herald-country-trigger"
              ref={countryPickerTrigger} aria-label={`Choose country, ${activeCountry.name}`}
              aria-expanded={countryPickerOpen} aria-controls="herald-country-menu"
              onClick={() => {
                if (countryPickerOpen) { closeCountryPicker(); return; }
                setCountrySearch("");
                setCountryPickerOpen(true);
                window.requestAnimationFrame(() => countryPickerSearch.current?.focus());
              }}>
              <span>{activeCountry.name}</span><span aria-hidden="true">⌄</span>
            </button>
            <div id="herald-country-menu" className="herald-country-menu"
              data-open={countryPickerOpen} inert={!countryPickerOpen}>
              <input type="search" ref={countryPickerSearch} value={countrySearch}
                aria-label="Search countries" placeholder="Search countries"
                className="app-control-input"
                onChange={(event) => setCountrySearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>("li button")?.focus();
                  }
                }} />
              <ul aria-label="Countries">
                {countryMatches.map((country) => (
                  <li key={country.mapId}>
                    <button type="button" aria-current={country.mapId === activeCountry.mapId ? "true" : undefined}
                      onClick={() => { handleSelect(country); closeCountryPicker(true); }}>{country.name}</button>
                  </li>
                ))}
              </ul>
              {!countryMatches.length ? <p role="status">No countries found</p> : null}
            </div>
          </div>
          <span className="sr-only" aria-live="polite">
            {worldIndexComplete
              ? "Live country index complete"
              : "Preparing country stories"}
          </span>
          <button
            type="button"
            onClick={() => setShowNewsPanel((current) => !current)}
            className="herald-action herald-panel-toggle"
            aria-label={showNewsPanel ? "Hide news panel" : "Show news panel"}
            aria-controls="country-news-panel"
            aria-expanded={showNewsPanel}
            title={showNewsPanel ? "Hide news panel" : "Show news panel"}
          >
            {showNewsPanel ? "Hide news" : "Show news"}
          </button>
          <button
            type="button"
            onClick={() => setShowTopics(true)}
            className="herald-action herald-map-legend"
            aria-label="Map legend"
          >
            <span className="flex items-center gap-1" aria-hidden="true">
              {CATEGORIES.slice(0, 3).map((item) => (
                <span
                  key={item}
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: categoryColor(item) }}
                />
              ))}
            </span>
            Map legend
          </button>
        </section>

        <div className="country-news-drawer">
        <aside
          id="country-news-panel"
          className={`country-news-panel--drawer ${
            showNewsPanel ? "" : "pointer-events-none"
          }`}
          aria-label={globalView ? "Global events" : "Country news panel"}
          aria-hidden={!showNewsPanel}
          inert={showNewsPanel ? undefined : true}
        >
          <div className="country-news-panel__header">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="herald-country-title">
                    {globalView ? "Global events" : activeCountry.name}
                  </h2>
                </div>
                <p className="herald-feed-meta">
                  {filteredEvents.length}{" "}
                  {filteredEvents.length === 1 ? "story" : "stories"}
                  {globalView && activeFeed.updatedAt ? ` · Updated ${formatTime(activeFeed.updatedAt)}` : ""}
                </p>
                {!globalView && fullCountryFeed?.coverage?.lastCheckedAt ? (
                  <p className="herald-feed-meta">
                    Last checked {formatTime(fullCountryFeed.coverage.lastCheckedAt)}
                    {fullCountryFeed.coverage.latestArticleAt
                      ? ` · Latest article ${formatTime(fullCountryFeed.coverage.latestArticleAt)}`
                      : ""}
                  </p>
                ) : null}
              </div>
              {filteredEvents[0] ? <div className="herald-signal-summary">
                <div className="font-mono text-lg text-white">
                  {filteredEvents[0].importanceScore}
                </div>
                <div className="font-mono text-[7px] uppercase tracking-[0.14em] text-[var(--muted)]">
                  Top signal
                </div>
              </div> : null}
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="herald-feed-meta">
                {!readerReady ? "Waiting for the live feed"
                  : globalView && !feedRefreshFailed ? "Refreshes every minute" : coverageStatus}
              </span>
              {!globalView ? (
                <button
                  type="button"
                  onClick={() =>
                    setCityCameraLocation({ country: activeCountry })
                  }
                  aria-label={`Open live cameras for ${activeCountry.name}`}
                  className="inline-flex shrink-0 items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--accent-surface)] px-3 py-2 text-[9px] font-medium text-[#c9fff5] transition hover:border-[var(--accent)] hover:bg-[var(--accent-surface)]"
                >
                  <span
                    className="herald-live-mark"
                    aria-hidden="true"
                  />
                  Live Cameras
                </button>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="herald-action" aria-pressed={followingCountry} onClick={toggleCountryFollow}>
                {followingCountry ? "Following country" : "Follow country"}
              </button>
              <button type="button" className="herald-action" onClick={shareCurrentView}>Share view</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2" aria-label="Story order">
              <button type="button" className="herald-action" aria-pressed={order === "signal"}
                onClick={() => { updateReaderView({ order: "signal" }); setVisibleEventLimit(EVENT_PAGE_SIZE); }}>
                Top stories
              </button>
              <button type="button" className="herald-action" aria-pressed={order === "latest"}
                onClick={() => { updateReaderView({ order: "latest" }); setVisibleEventLimit(EVENT_PAGE_SIZE); }}>
                Latest
              </button>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <FilterSelect
                label="Filter by category"
                value={category}
                onChange={(value) => {
                  updateReaderView({ category: value as ReaderView["category"] });
                  setVisibleEventLimit(EVENT_PAGE_SIZE);
                  setConnectionEventId(null);
                }}
              >
                <option value="All">All topics</option>
                {CATEGORIES.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </FilterSelect>
              <FilterSelect
                label="Filter by signal strength"
                value={signalStrength}
                onChange={(value) => {
                  updateReaderView({ signal: value as ReaderView["signal"] });
                  setVisibleEventLimit(EVENT_PAGE_SIZE);
                  setConnectionEventId(null);
                }}
              >
                {["All", "Very strong", "Strong", "Building", "Early"].map(
                  (item) => (
                    <option key={item}>{item}</option>
                  ),
                )}
              </FilterSelect>
              <FilterSelect
                label="Filter by time range"
                value={timeRange}
                onChange={(value) => {
                  updateReaderView({ time: value as ReaderView["time"] });
                  setVisibleEventLimit(EVENT_PAGE_SIZE);
                  setConnectionEventId(null);
                }}
              >
                {["24 hours", "3 days", "7 days", "All stories"].map(
                  (item) => (
                    <option key={item}>{item}</option>
                  ),
                )}
              </FilterSelect>
            </div>
            {availableLanguages.length || language ? (
              <label className="mt-2 block text-sm">
                <span className="sr-only">Filter by original language</span>
                <select className="app-control-select h-9 w-full px-2" value={language}
                  onChange={(event) => { updateReaderView({ language: event.target.value }); setVisibleEventLimit(EVENT_PAGE_SIZE); }}>
                  <option value="">All reporting languages</option>
                  {[...new Set([...availableLanguages, language].filter(Boolean))].map((code) => (
                    <option key={code} value={code}>{code.toUpperCase()}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="mt-2 block">
              <span className="sr-only">Search news</span>
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  updateReaderView({ search: event.target.value }, true);
                  setVisibleEventLimit(EVENT_PAGE_SIZE);
                  setConnectionEventId(null);
                }}
                placeholder="Search headlines, summaries, sources…"
                className="app-control-input h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 text-xs text-white placeholder:text-[#657286]"
              />
            </label>
          </div>

          <div className="herald-stories">
            {!readerReady ? (
              <div className="herald-story" role="status">
                <h3 className="herald-headline">
                  {startupFailed ? "The live world feed is unavailable" : "Preparing the live world"}
                </h3>
                <p className="herald-summary">
                  {startupFailed ? "The news service could not be reached. Try again in a moment." : "Country stories will appear here as soon as the feed is ready."}
                </p>
                {startupFailed ? (
                  <button type="button" className="herald-action mt-3" onClick={() => {
                    setInitialWorldDecodeFailed(false);
                    setFeedAttempt((current) => current + 1);
                  }}>
                    Retry live feed
                  </button>
                ) : null}
              </div>
            ) : filteredEvents.length ? (
              <>
                {visibleStories.map(({ event, hasConnections }) => {
                  const href = storyHref(event, globalView ? undefined : activeCountry.name);
                  return (
                    <EventCard
                      key={event.id}
                      event={event}
                      hasConnections={hasConnections}
                      connectionFocused={connectionEventId === event.id}
                      onActivate={() => handleEventActivate(event)}
                      href={href}
                      saved={Boolean(href && library.saved.some((story) => story.href === href))}
                      onSave={() => toggleSaved(href, event)}
                    />
                  );
                })}
                {visibleStories.length < filteredEvents.length ? (
                  <div className="border-t border-[var(--line)] pt-5 text-center">
                    <p className="text-[10px] text-[var(--muted)]">
                      Showing {visibleStories.length} of {filteredEvents.length}{" "}
                      matching events
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleEventLimit((current) => current + EVENT_PAGE_SIZE)
                      }
                      className="mt-3 rounded-lg border border-[var(--line)] px-4 py-2 text-[10px] font-medium text-[#cad3df] transition hover:border-[var(--accent)] hover:bg-[var(--accent-surface)] hover:text-white"
                    >
                      Load more stories
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="grid min-h-60 place-items-center rounded-xl border border-dashed border-[var(--line)] p-8 text-center">
                <div>
                  <div
                    className="mx-auto h-8 w-8 rounded-full border border-[#59687d] shadow-[inset_0_0_0_8px_#101722]"
                    aria-hidden="true"
                  />
                  <h3 className="mt-3 text-sm font-medium">
                    {noRecentEvents
                      ? "No events in the last 7 days"
                      : !globalView && !baseEvents.length && !hasActiveFilters
                        ? fullCountryFeed?.coverage?.scanStatus === "failed"
                          ? "Coverage temporarily unavailable"
                          : `No recent news for ${activeCountry.name}`
                        : globalView && !baseEvents.length && !hasActiveFilters
                          ? "No live global events"
                          : "No matching events"}
                  </h3>
                  <p className="mt-2 text-xs leading-5 text-[var(--muted)]">
                    {noRecentEvents
                      ? "Older headlines are still available."
                      : !globalView && !baseEvents.length && !hasActiveFilters
                        ? "No matching headlines were found in the last seven days."
                        : globalView && !baseEvents.length && !hasActiveFilters
                          ? "New global stories will appear here."
                          : "Broaden the filters or try a different search term."}
                  </p>
                  {noRecentEvents ? (
                    <button
                      type="button"
                      onClick={() => {
                        updateReaderView({ time: "All stories" });
                        setVisibleEventLimit(EVENT_PAGE_SIZE);
                      }}
                      className="mt-4 rounded-lg border border-[var(--line)] px-3 py-2 text-[10px] text-[#cad3df] hover:bg-[var(--panel-2)]"
                    >
                      Show all stories
                    </button>
                  ) : hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={() => {
                        updateReaderView({ category: "All", signal: "All", time: "7 days", search: "", language: "" });
                        setVisibleEventLimit(EVENT_PAGE_SIZE);
                        setConnectionEventId(null);
                      }}
                      className="mt-4 rounded-lg border border-[var(--line)] px-3 py-2 text-[10px] text-[#cad3df] hover:bg-[var(--panel-2)]"
                    >
                      Reset filters
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </aside>
        </div>
      </div>
      {shareLink ? (
        <NewsModalShell titleId="share-view-title" title="Share this view" eyebrow="Hemisphere Herald"
          description="The link opens this country, story order, and current filters." onClose={() => setShareLink("")}>
          <label className="mt-4 block text-sm" htmlFor="herald-share-link">View link</label>
          <input className="app-control-input mt-2 w-full p-3" id="herald-share-link" readOnly
            onFocus={(event) => event.target.select()} value={shareLink} />
          <button type="button" className="herald-action mt-3" onClick={() => {
            void navigator.clipboard?.writeText(shareLink).then(() => setShareCopied(true)).catch(() => {
              const input = document.getElementById("herald-share-link");
              if (input instanceof HTMLInputElement) { input.focus(); input.select(); }
            });
          }}>Copy link</button>
          {shareCopied ? <p className="mt-2 text-sm" role="status">Link copied</p> : null}
        </NewsModalShell>
      ) : null}
      {readerPanel ? (
        <NewsModalShell titleId="herald-reader-title" eyebrow="Hemisphere Herald"
          title={readerPanel === "saved" ? "Saved stories" : "Following"}
          description="Your reading list is saved on this device."
          onClose={() => setReaderPanel(null)}>
            <nav className="mt-4 flex gap-2" aria-label="Reading list">
              <button type="button" className="herald-action" aria-pressed={readerPanel === "saved"} onClick={() => setReaderPanel("saved")}>Saved stories</button>
              <button type="button" className="herald-action" aria-pressed={readerPanel === "following"} onClick={() => setReaderPanel("following")}>Following</button>
            </nav>
          {readerPanel === "saved" ? (
            library.saved.length ? (
              <ul className="mt-4 grid gap-3">
                {library.saved.map((story) => (
                  <li key={story.href} className="herald-story flex items-center justify-between gap-3">
                    <a className="underline underline-offset-4" href={story.href}>{story.headline}</a>
                    <button type="button" className="herald-action" aria-label={`Remove ${story.headline}`}
                      onClick={() => updateReaderLibrary((current) => ({ ...current,
                        saved: current.saved.filter((item) => item.href !== story.href) }))}>Remove</button>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-4">Save stories as you read to find them here later.</p>
          ) : null}
          {readerPanel === "following" ? (
            library.followed.length ? (
              <ul className="mt-4 flex flex-wrap gap-2" aria-label="Followed countries">
                {library.followed.map((country) => (
                  <li key={country.id}><button type="button" className="herald-action" aria-label={`Unfollow ${country.name}`}
                    onClick={() => updateReaderLibrary((current) => ({ ...current,
                      followed: current.followed.filter((item) => item.id !== country.id) }))}>{country.name} ×</button></li>
                ))}
              </ul>
            ) : <p className="mt-4">Follow a country from its news panel to see its latest stories here.</p>
          ) : null}
          {followingStories.length ? (
            <div className="mt-5">
              <h3 className="herald-kicker">Latest from followed countries</h3>
              <ul className="mt-3 grid gap-3">
                {followingStories.map(({ event, country, href }) => (
                  <li className="herald-story" key={href}>
                    <a className="font-medium underline underline-offset-4" href={href}>{event.headline}</a>
                    <p className="herald-feed-meta">{country} · {formatTime(event.lastUpdatedAt)}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </NewsModalShell>
      ) : null}
      {showMethodology ? (
        <MethodologyModal onClose={() => setShowMethodology(false)} />
      ) : null}
      {showTopics ? (
        <TopicsModal onClose={() => setShowTopics(false)} />
      ) : null}
      {showLiveSituation ? (
        <LiveSituationModal
          events={situationEvents}
          onClose={() => setShowLiveSituation(false)}
        />
      ) : null}
      {showLiveNews ? (
        <LiveNewsModal onClose={() => setShowLiveNews(false)} />
      ) : null}
      {cityCameraLocation ? (
        <CityCameraModal
          key={`${cityCameraLocation.country.mapId}-${cityCameraLocation.capital ?? "country"}`}
          location={cityCameraLocation}
          onClose={() => setCityCameraLocation(null)}
        />
      ) : null}
    </main>
  );
}

// Keep the previous export available for existing integrations.
export const WorldPulseApp = HemisphereHeraldApp;
