/// <reference lib="webworker" />

import { decodeLiveWorldView } from "@/lib/world-snapshot";
import type { MapCountry } from "@/lib/types";

interface SnapshotWorkerRequest {
  bytes: ArrayBuffer;
  countries: MapCountry[];
  latestGeneratedAt: string;
}

self.onmessage = (event: MessageEvent<SnapshotWorkerRequest>) => {
  try {
    const { bytes, countries, latestGeneratedAt } = event.data;
    self.postMessage({
      ok: true,
      payload: decodeLiveWorldView(bytes, countries, latestGeneratedAt),
    });
  } catch (error) {
    self.postMessage({
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "The live world feed could not be prepared.",
    });
  }
};

export {};
