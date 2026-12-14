import Link from "next/link";
import { ReaderPage, ReaderTitle } from "@/components/reader-page";

export default function StoryNotFound() {
  return (
    <ReaderPage>
      <ReaderTitle>Story no longer in the live index</ReaderTitle>
      <p className="mt-4 max-w-prose text-[var(--muted)]">
        Stories can leave the live index as coverage ages. Try the news map or today’s briefing for current reporting.
      </p>
      <div className="mt-5 flex flex-wrap gap-4">
        <Link href="/" className="inline-flex min-h-11 items-center text-sm text-[var(--accent)] underline">Open the news map</Link>
        <Link href="/briefing" prefetch={false} className="inline-flex min-h-11 items-center text-sm text-[var(--accent)] underline">Read today’s briefing</Link>
      </div>
    </ReaderPage>
  );
}
