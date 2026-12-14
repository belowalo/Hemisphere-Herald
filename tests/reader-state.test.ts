import { expect, it } from "vitest";
import { parseReaderLibrary, readReaderView, readerQuery } from "@/lib/reader-state";
import { storyReportKey } from "@/lib/story-links";

it("round trips a shareable country, topic, time window and search", () => {
  const view = readReaderView("?country=392&topic=Economy&time=3+days&q=trade&order=latest&lang=fr-CA");
  expect(view).toMatchObject({ country: "392", category: "Economy", time: "3 days", search: "trade", order: "latest" });
  expect(readReaderView(readerQuery(view))).toEqual(view);
  expect(view.language).toBe("fr-ca");
});

it("rejects unsafe saved destinations and keeps article identity stable across tracking variants", () => {
  expect(parseReaderLibrary('{"saved":[{"href":"//example.test","headline":"unsafe","country":"Canada"}]}').saved).toEqual([]);
  expect(storyReportKey("https://example.test/story?id=3&utm_campaign=one#top"))
    .toBe(storyReportKey("https://example.test/story?id=3"));
  expect(storyReportKey("https://example.test/story?id=3"))
    .not.toBe(storyReportKey("https://example.test/story?id=4"));
});
