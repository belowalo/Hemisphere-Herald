"use client";

import { useRef, useState } from "react";

const issues = [
  "Incorrect country assignment",
  "Duplicate or incorrectly grouped story",
  "Broken publisher link",
  "Publisher attribution",
  "Other",
] as const;

export function CorrectionDraft({ initialLink }: { initialLink: string }) {
  const [issue, setIssue] = useState<string>(issues[0]);
  const [link, setLink] = useState(initialLink);
  const [details, setDetails] = useState("");
  const [feedback, setFeedback] = useState("");
  const output = useRef<HTMLTextAreaElement>(null);
  const report = `Hemisphere Herald correction\nIssue: ${issue}\nLink: ${link.trim() || "(link unavailable)"}\n\n${details.trim()}`;
  const control = "mt-1 block w-full rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm text-white";

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setFeedback("Copied. You can now share the report yourself.");
    } catch {
      output.current?.focus();
      output.current?.select();
      setFeedback("Copy the selected report using your device’s copy command.");
    }
  };

  return (
    <section aria-label="Write a correction" className="mt-8 grid max-w-2xl gap-4">
      <label className="text-sm font-medium">
        Issue type
        <select className={control} value={issue} onChange={(event) => setIssue(event.target.value)}>
          {issues.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium">
        Story or map link
        <input className={control} maxLength={512} value={link} onChange={(event) => setLink(event.target.value)} />
      </label>
      <label className="text-sm font-medium">
        Details or a better source
        <textarea className={control} rows={4} maxLength={1500} value={details} onChange={(event) => setDetails(event.target.value)} />
      </label>
      <label className="text-sm font-medium">
        Correction draft
        <textarea className={control} ref={output} rows={5} readOnly value={report} />
      </label>
      <button type="button" onClick={() => void copyReport()} className="min-h-11 justify-self-start rounded-lg border border-[var(--line)] px-4 text-sm text-[var(--accent)]">
        Copy report
      </button>
      <p className="text-sm text-[var(--muted)]" role="status">{feedback}</p>
    </section>
  );
}
