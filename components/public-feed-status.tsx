"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ReaderTime } from "./reader-page";
import type { WorldPulseDiagnostics } from "@/lib/types";

function isPublicHealth(value: unknown): value is WorldPulseDiagnostics {
  if (!value || typeof value !== "object") return false;
  const health = value as Partial<WorldPulseDiagnostics>;
  return (health.status === "healthy" || health.status === "degraded") &&
    typeof health.fresh === "boolean" &&
    typeof health.liveIndexGeneratedAt === "string" &&
    Number.isFinite(Date.parse(health.liveIndexGeneratedAt)) &&
    Number.isInteger(health.countriesWithNews) &&
    Number.isInteger(health.totalCountries);
}

export function PublicFeedStatus() {
  const activeRequest = useRef<AbortController | null>(null);
  const [health, setHealth] = useState<WorldPulseDiagnostics | null>(null);
  const [checking, setChecking] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  const check = useCallback(async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    try {
      const response = await fetch("/api/diagnostics/world", {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error("Feed status is unavailable.");
      const data: unknown = await response.json();
      if (!isPublicHealth(data)) throw new Error("Feed status was not recognized.");
      if (!controller.signal.aborted) {
        setHealth(data);
        setUnavailable(false);
      }
    } catch {
      if (!controller.signal.aborted) setUnavailable(true);
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }, []);

  useEffect(() => {
    const initialCheck = window.setTimeout(() => void check(), 0);
    return () => {
      window.clearTimeout(initialCheck);
      activeRequest.current?.abort();
    };
  }, [check]);

  const label = unavailable
    ? "Status unavailable"
    : checking ? "Checking the feed" : health?.status === "healthy" && health.fresh
      ? "Feed up to date"
      : "Feed delayed or partially available";

  return (
    <section aria-label="Feed health" className="mt-7 max-w-2xl rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-5">
      <p role="status" className="font-semibold text-[var(--accent)]">{label}</p>
      {unavailable ? (
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
          {health ? "The latest check failed. The details below come from the last available reading." : "The status index could not be reached. Check again in a moment."}
        </p>
      ) : null}
      {health ? (
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-[var(--muted)]">Last live index</dt><dd className="mt-1"><ReaderTime value={health.liveIndexGeneratedAt} /></dd></div>
          <div><dt className="text-[var(--muted)]">Map entries with indexed news</dt><dd className="mt-1">{health.countriesWithNews} of {health.totalCountries}</dd></div>
        </dl>
      ) : null}
      <button type="button" disabled={checking} onClick={() => { setChecking(true); void check(); }} className="mt-4 min-h-11 rounded-lg border border-[var(--line)] px-4 text-sm text-white disabled:opacity-50">
        Check again
      </button>
    </section>
  );
}
