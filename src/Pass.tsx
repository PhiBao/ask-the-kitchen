import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { TARGET_LABELS, type Target } from "../shared/domain";

type PassQuestion = {
  axis: "ingredients" | "equipment";
  text: string;
  state: "staffSaid" | "unresolved" | "conflict";
  quote?: string;
  atMs?: number;
};

export type PassData = {
  branchName: string;
  branchAddress: string;
  timezone: string;
  isRehearsal: boolean;
  calledAt: number | null;
  expiresAt: number | null;
  topics: string[];
  dishes: Array<{ label: string; questions: PassQuestion[] }>;
};

export function formatWhen(ms: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: timezone,
      timeZoneName: "short",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

function labelFor(state: PassQuestion["state"]): string {
  if (state === "staffSaid") return "Staff said";
  if (state === "conflict") return "Conflicting statements";
  return "Not answered or could not confirm";
}

function gapText(state: PassQuestion["state"]): string {
  if (state === "conflict") return "Conflicting statements were recorded and not resolved.";
  return "Not answered or could not confirm on this call.";
}

function axisLabel(axis: PassQuestion["axis"]): string {
  return axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact";
}

export function PassView({ data, embedded = false }: { data: PassData; embedded?: boolean }) {
  const open = data.dishes.flatMap((d) =>
    d.questions.filter((q) => q.state !== "staffSaid").map((q) => ({ dish: d.label, q })),
  );
  const expiry = data.expiresAt ? formatWhen(data.expiresAt, data.timezone) : "at expiry";
  const called = data.calledAt ? formatWhen(data.calledAt, data.timezone) : "—";

  const body = (
    <article className="pass-paper" aria-label="Called-Ahead Pass">
      <p className="pass-wordmark">Ask the Kitchen</p>
      <p className="pass-kicker">Called-Ahead Pass · private</p>
      <h1 className="pass-heading">Please confirm these details with us now.</h1>
      <p className="pass-lead">This records a past conversation, not a guarantee. Ingredients and preparation can change.</p>

      <div className="pass-meta">
        <span><strong>{data.branchName}</strong></span>
        <span>{data.branchAddress}</span>
        <span>Call: {called}</span>
        <span>Topics: {data.topics.length ? data.topics.map((t) => TARGET_LABELS[t as Target] ?? t).join(", ") : "None selected"}</span>
        <span>Expires: {expiry}</span>
      </div>

      {data.isRehearsal ? (
        <p className="notice notice--warn">
          <strong>Technical rehearsal</strong> · the person answering was a consenting simulated staff member, not a restaurant. This is not restaurant validation and cannot be published as proof.
        </p>
      ) : null}

      {open.length > 0 ? (
        <>
          <p className="pass-section-title">Still open</p>
          <ul className="pass-open-list">
            {open.map((o, i) => (
              <li key={`${o.dish}-${o.q.axis}-${i}`}>
                <p className="pass-open-dish">{o.dish} · {axisLabel(o.q.axis)}</p>
                <p className="pass-open-q">{o.q.text}</p>
                <p className="pass-gap" style={{ marginTop: 4 }}>{labelFor(o.q.state)}</p>
              </li>
            ))}
          </ul>
          <div className="pass-rule" />
        </>
      ) : null}

      <p className="pass-section-title">What staff said</p>
      {data.dishes.map((dish, di) => (
        <section className="pass-dish" key={`${dish.label}-${di}`} aria-label={`Dish ${dish.label}`}>
          <h2 className="pass-dish-name">{dish.label}</h2>
          {dish.questions.map((q, qi) => (
            <div className="pass-q" key={`${q.axis}-${qi}`}>
              <span className="axis-label">{axisLabel(q.axis)}</span>
              <p className="pass-question">{q.text}</p>
              <p className="pass-answer-label">{labelFor(q.state)}</p>
              {q.state === "staffSaid" && q.quote ? (
                <blockquote className="pass-quote">“{q.quote}”</blockquote>
              ) : (
                <p className="pass-gap">{gapText(q.state)}</p>
              )}
            </div>
          ))}
        </section>
      ))}

      <p className="pass-footer-note">
        Anyone with this link can read it until it expires. This pass is a private conversation aid, never clearance.
      </p>
    </article>
  );

  if (embedded) return body;
  return <div className="pass-wrap">{body}</div>;
}

function PassUnavailable({ retry, note }: { retry?: () => void; note?: string }) {
  return (
    <main className="pass-page">
      <div className="pass-unavailable" role="status">
        <p className="pass-wordmark" style={{ marginBottom: 14 }}>Ask the Kitchen</p>
        <h1>This pass isn’t available.</h1>
        <p>Ask the sender for a new link.</p>
        {note ? <p style={{ marginTop: 8 }}>{note}</p> : null}
        {retry ? (
          <div className="actions">
            <button type="button" className="btn-outline" onClick={retry}>Try again</button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

class PassBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    // Deliberately no telemetry on the pass route.
  }
  render() {
    if (this.state.failed) {
      return <PassUnavailable note="We could not verify this pass. Check the connection and try again." retry={this.props.onRetry} />;
    }
    return this.props.children;
  }
}

function PassReader({ token, onExpired }: { token: string; onExpired: () => void }) {
  const pass = useQuery(api.passes.read, { token });

  useEffect(() => {
    if (!pass?.expiresAt) return;
    const ms = pass.expiresAt - Date.now();
    if (ms <= 0) {
      onExpired();
      return;
    }
    const timer = window.setTimeout(onExpired, Math.min(ms + 20, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [pass?.expiresAt, onExpired]);

  useEffect(() => {
    const recheck = () => {
      if (pass?.expiresAt && Date.now() >= pass.expiresAt) onExpired();
    };
    const onVis = () => { if (!document.hidden) recheck(); };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pass?.expiresAt, onExpired]);

  if (pass === undefined) {
    return (
      <main className="pass-page">
        <div className="pass-wrap">
          <div className="pass-paper" role="status" aria-live="polite">
            <p className="pass-wordmark">Ask the Kitchen</p>
            <p className="pass-kicker">Called-Ahead Pass · private</p>
            <p className="pass-heading" style={{ fontSize: 22 }}>Opening pass…</p>
            <div className="skeleton-line mid" aria-hidden="true" />
            <div className="skeleton-line" aria-hidden="true" />
          </div>
        </div>
      </main>
    );
  }
  if (pass === null) return <PassUnavailable />;
  return (
    <main className="pass-page">
      <PassView data={pass as PassData} />
    </main>
  );
}

export function PassPage() {
  const params = useParams();
  const [token, setToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [networkBlocked, setNetworkBlocked] = useState(false);
  const [expired, setExpired] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  // The bearer token is taken from the fragment (or a legacy logical path) once,
  // then removed from the address bar before paint and kept only in memory.
  useLayoutEffect(() => {
    const hash = window.location.hash && window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
    const raw = hash || (params.token ?? "");
    const t = raw && /^[A-Za-z0-9_-]{20,128}$/.test(raw) ? raw : null;
    tokenRef.current = t;
    setToken(t);
    if (window.location.pathname !== "/p" || window.location.hash) {
      window.history.replaceState(null, "", "/p");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Forward/back, bfcache restores and going offline must never show stale content.
  useEffect(() => {
    const clear = () => {
      tokenRef.current = null;
      setToken(null);
      setBlocked(false);
      setNetworkBlocked(false);
    };
    const offline = () => {
      setBlocked(true);
      setNetworkBlocked(true);
    };
    const persisted = (e: PageTransitionEvent) => {
      if (e.persisted) clear();
    };
    window.addEventListener("popstate", clear);
    window.addEventListener("offline", offline);
    window.addEventListener("pageshow", persisted);
    return () => {
      window.removeEventListener("popstate", clear);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pageshow", persisted);
    };
  }, []);

  useEffect(() => {
    const recheck = () => {
      if (!navigator.onLine) {
        setBlocked(true);
        setNetworkBlocked(true);
      }
    };
    window.addEventListener("online", recheck);
    return () => window.removeEventListener("online", recheck);
  }, []);

  const onExpired = () => setExpired(true);

  if (!token || blocked || expired) {
    if (networkBlocked) {
      return (
        <PassUnavailable
          note="The connection dropped, so this pass was cleared."
          retry={() => {
            if (!tokenRef.current) return;
            setBlocked(false);
            setNetworkBlocked(false);
            setExpired(false);
            setToken(tokenRef.current);
            setRetryKey((k) => k + 1);
          }}
        />
      );
    }
    return <PassUnavailable />;
  }

  const active = token;
  return (
    <PassBoundary key={retryKey} onRetry={() => setRetryKey((k) => k + 1)}>
      <PassReader token={active} onExpired={onExpired} />
    </PassBoundary>
  );
}
