import type { ReactNode } from "react";

export function Sheet({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <section className="sheet" aria-label={title}>
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="field-label">{label}</label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

export function CheckRow({
  checked,
  onChange,
  label,
  detail,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  detail?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`check-row${disabled ? " is-disabled" : ""}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="check-label">{label}</span>
        {detail ? <span className="check-detail">{detail}</span> : null}
      </span>
    </label>
  );
}

export function PhaseLine({ stage }: { stage: string }) {
  const map: Record<string, string> = {
    draft: "Draft · add a menu",
    analyzing: "Reading the menu…",
    review: "Review the questions",
    scheduled: "Request received",
    dialing: "Dialing",
    awaitingKey: "Waiting for recording consent",
    interviewing: "Asking questions",
    indexing: "Call ended · preparing notes",
    reviewAudio: "Review what staff said",
    complete: "Complete",
    partial: "Partial",
    refused: "Staff declined or did not consent",
    withdrawn: "Withdrawn",
    cancelled: "Cancelled",
    failed: "Call failed",
    noAnswer: "No answer",
    expired: "Expired",
  };
  return <p className="phase">{map[stage] ?? stage}</p>;
}
