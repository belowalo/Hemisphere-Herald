import type { Metadata } from "next";
import { PublicFeedStatus } from "@/components/public-feed-status";
import { ReaderPage, ReaderTitle } from "@/components/reader-page";

export const metadata: Metadata = {
  title: "Feed status | Hemisphere Herald",
  description: "Check the age and coverage of the Hemisphere Herald live news index.",
  alternates: { canonical: "/status" },
  robots: { index: false, follow: true },
};

export default function StatusPage() {
  return (
    <ReaderPage>
      <ReaderTitle>Feed status</ReaderTitle>
      <p className="mt-5 max-w-prose text-base leading-7 text-[var(--muted)]">
        This check shows when the latest index was published and how many map entries contained news.
        Coverage can be incomplete while a provider or country scan is delayed.
      </p>
      <PublicFeedStatus />
    </ReaderPage>
  );
}
