import type { Metadata } from "next";
import { CorrectionDraft } from "@/components/correction-draft";
import { ReaderPage, ReaderTitle } from "@/components/reader-page";

export const metadata: Metadata = {
  title: "Corrections | Hemisphere Herald",
  description: "Prepare a correction report for a Hemisphere Herald story or source.",
  alternates: { canonical: "/corrections" },
};

export default async function CorrectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ story?: string | string[] }>;
}) {
  const { story } = await searchParams;
  const path = typeof story === "string" && /^\/story\/[\w%\p{L}\p{N}-]+\/[0-9a-f]{16}$/u.test(story) ? story : "";

  return (
    <ReaderPage>
      <ReaderTitle>Corrections</ReaderTitle>
      <p className="mt-5 max-w-prose text-base leading-7 text-[var(--muted)]">
        Prepare and copy a report about a story, publisher, or country assignment. The draft stays in this browser until you share it.
      </p>
      <CorrectionDraft initialLink={path} />
    </ReaderPage>
  );
}
