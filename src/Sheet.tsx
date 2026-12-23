import type { ReactNode } from "react";

export function phaseLabel(stage: string): string {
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
  return map[stage] ?? stage;
}

export function Sheet({
  children,
  title,
  className = "",
}: {
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`.trim()} aria-label={title}>
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>{label}</label>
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
  return <span className="phase">{phaseLabel(stage)}</span>;
}

export function LoadingPage({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="sheet page-frame">
      <section className="panel state-panel" role="status" aria-live="polite">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        <p className="lead">{children ?? "Loading the latest state from this household."}</p>
        <div className="skeleton-line mid" aria-hidden="true" />
        <div className="skeleton-line" aria-hidden="true" />
        <div className="skeleton-line short" aria-hidden="true" />
      </section>
    </div>
  );
}
