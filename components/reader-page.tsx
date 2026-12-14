import Link from "next/link";
import type { ReactNode } from "react";

export function ReaderPage({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-[var(--background)] text-[#f6f7f9]">
      <div className="mx-auto max-w-4xl px-4 pb-16 pt-6 sm:px-7 sm:pt-10">
        <header className="border-b border-[var(--line)] pb-5">
          <Link href="/" className="inline-flex min-h-9 items-center font-mono text-xs uppercase tracking-[0.14em] text-[var(--accent)]">
            Hemisphere Herald
          </Link>
          <Link href="/" className="ml-5 inline-flex min-h-9 items-center text-sm text-[var(--muted)] underline underline-offset-4">
            Back to the globe
          </Link>
        </header>
        <div className="mt-8 sm:mt-10">{children}</div>
      </div>
    </main>
  );
}

export function ReaderTitle({ children }: { children: ReactNode }) {
  return <h1 className="text-3xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl">{children}</h1>;
}

const readerTimeFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function ReaderTime({ value }: { value: string }) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? <time dateTime={new Date(timestamp).toISOString()}>{readerTimeFormat.format(timestamp)} UTC</time>
    : <>Time unavailable</>;
}
