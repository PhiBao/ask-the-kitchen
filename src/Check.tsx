import { useEffect, useRef, useState } from "react";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { Link, useParams } from "react-router";
import { Copy, Share2, Shield, Volume2, X } from "lucide-react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { TARGET_LABELS, type Target } from "../shared/domain";
import { CONSENT_PROMPT } from "../shared/questions";
import { AudioReview, fmt } from "./Audio";
import { CheckRow, LoadingPage, PhaseLine, phaseLabel } from "./Sheet";
import { PassView, formatWhen, type PassData } from "./Pass";
import { SignInButton } from "./Auth";

const ERROR_TEXT: Record<string, string> = {
  forbidden: "Calling is not enabled: this pilot needs the founder-permitted operator, an active written grant and an open scheduled slot.",
  invalid: "That action is not valid for this check right now.",
  stale: "The plan changed. Reload and review again — approval requires the current plan.",
  closed: "That restaurant's scheduled calling window is closed or almost over.",
  limit: "The pilot call limit has been reached or this branch already had a call in the last 24 hours.",
  consentRequired: "Confirm both consent statements first.",
  notFound: "This check is not available.",
  unauthenticated: "Sign in again to continue.",
};

function message(code: string | undefined, fallback = "Something went wrong. Try again."): string {
  return (code && ERROR_TEXT[code]) || fallback;
}

function errorCode(err: unknown): string | undefined {
  const raw = err instanceof Error ? err.message : "";
  const code = raw.replace(/^.*?:\s*/, "").trim();
  return code || undefined;
}

const EVIDENCE_LABEL: Record<string, string> = {
  waiting: "Waiting for review",
  candidate: "Unreviewed candidate quote",
  staffSaid: "Staff said",
  conflict: "Conflicting statements",
  unresolved: "Not answered or could not confirm",
};

const PASS_REASON: Record<string, string> = {
  notReady: "Finish reviewing the call before creating a pass.",
  noAudio: "A Called-Ahead Pass needs the call recording.",
  noReviewedAnswer: "At least one answer must be reviewed and confirmed before a pass can be made.",
  expired: "The two-hour pass window after the call ended has passed.",
};

function passReasonText(reason: string | null | undefined): string {
  return (reason && PASS_REASON[reason]) || "A Called-Ahead Pass is not available for this check.";
}

export function CheckPage() {
  const { id } = useParams();
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const check = useQuery(api.checks.get, id && isAuthenticated ? { id: id as Id<"checks"> } : "skip");
  const permits = useQuery(api.pilot.myPermit, check && check.isOwner ? { home: check.homeId } : "skip");
  const passPreview = useQuery(
    api.passes.preview,
    check && check.isOwner && ["complete", "partial"].includes(check.stage)
      ? { check: check.id as Id<"checks"> }
      : "skip",
  );
  const authorize = useMutation(api.checks.authorize);
  const cancel = useMutation(api.checks.cancel);
  const review = useMutation(api.evidence.review);
  const issuePass = useAction(api.passes.issue);
  const revokePass = useMutation(api.passes.revoke);

  const [grant, setGrant] = useState("");
  const [readPlan, setReadPlan] = useState(false);
  const [shareConsent, setShareConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seekRequest, setSeekRequest] = useState<{ ms: number; n: number } | null>(null);
  const [expired, setExpired] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [passBusy, setPassBusy] = useState(false);
  const [passError, setPassError] = useState("");
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [shareNote, setShareNote] = useState("");
  const [passExpired, setPassExpired] = useState(false);
  const linkInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!check) return;
    const t = window.setTimeout(() => setExpired(Date.now() > check.expiresAt), Math.max(0, check.expiresAt - Date.now()) + 50);
    return () => window.clearTimeout(t);
  }, [check]);

  useEffect(() => {
    const expiresAt = (passPreview as any)?.expiresAt as number | null | undefined;
    if (!expiresAt) return;
    const ms = expiresAt - Date.now();
    if (ms <= 0) {
      setPassExpired(true);
      return;
    }
    const timer = window.setTimeout(() => setPassExpired(true), Math.min(ms + 20, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [passPreview]);

  useEffect(() => {
    if (!previewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !passBusy) setPreviewOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen, passBusy]);

  // A token in this tab lives only in component state; never localStorage/sessionStorage.
  useEffect(() => () => setLink(null), []);

  if (!id) {
    return (
      <div className="sheet page-frame">
        <section className="panel state-panel">
          <p className="eyebrow">Check</p>
          <h1 className="page-title">No check was selected.</h1>
          <p className="lead"><Link to="/new">Start a new check</Link>.</p>
        </section>
      </div>
    );
  }
  if (authLoading) {
    return <LoadingPage eyebrow="Check" title="Checking sign-in…">Opening your private question sheet.</LoadingPage>;
  }
  if (!isAuthenticated) {
    return (
      <div className="sheet page-frame">
        <section className="panel state-panel">
          <p className="eyebrow">Check</p>
          <h1 className="page-title">Sign in to open this check.</h1>
          <p className="lead">Checks are private to a household. Sign in with the account that owns or collaborates on this question sheet.</p>
          <div className="actions"><SignInButton label="Sign in" /></div>
        </section>
      </div>
    );
  }
  if (check === undefined) {
    return <LoadingPage eyebrow="Check" title="Opening check…">Loading your question sheet and its latest state.</LoadingPage>;
  }
  if (check === null) {
    return (
      <div className="sheet page-frame">
        <section className="panel state-panel">
          <p className="eyebrow">Check</p>
          <h1 className="page-title">This check isn’t available.</h1>
          <p className="lead">It may belong to another household or have been removed.</p>
          <div className="actions"><Link className="btn-primary" to="/new">Start a new check</Link></div>
        </section>
      </div>
    );
  }
  if (expired) {
    return (
      <div className="sheet page-frame">
        <section className="panel state-panel">
          <p className="eyebrow">Check</p>
          <h1 className="page-title">This check has expired.</h1>
          <p className="lead">Drafts expire after 24 hours. Start a new check to ask again.</p>
          <div className="actions"><Link className="btn-primary" to="/new">Start a new check</Link></div>
        </section>
      </div>
    );
  }

  const activePermits = (permits ?? []).filter((p: any) => p.expiresAt > Date.now());
  const selectedGrant = grant || (activePermits[0]?.grant ?? "");
  const isPlanPhase = ["review", "draft", "analyzing", "scheduled"].includes(check.stage);
  const isCallPhase = ["scheduled", "dialing", "awaitingKey", "interviewing", "indexing", "audioReceived"].includes(check.stage);
  const isReviewPhase = ["indexing", "reviewAudio", "complete", "partial"].includes(check.stage);
  const isTerminal = ["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"].includes(check.stage);
  const evidenceByQuestion = new Map((check.evidence as any[]).map((e: any) => [e.questionId, e]));
  const items = check.menu.filter((m: any) => check.chosen.includes(m.id));
  const dishLabel = (itemId: number) => items.find((m: any) => m.id === itemId)?.label ?? `Dish ${itemId}`;
  const isOwner = !!check.isOwner;
  const hasAudio = !!check.hasAudio;

  async function onApprove() {
    if (!check || !selectedGrant) return;
    setBusy(true);
    setError("");
    try {
      await authorize({
        id: check.id as Id<"checks">,
        revision: check.revision,
        grant: selectedGrant as Id<"grants">,
        requestId: crypto.randomUUID(),
        sharingConsent: shareConsent,
      });
    } catch (err) {
      setError(message(errorCode(err)));
    } finally {
      setBusy(false);
    }
  }

  async function onStop() {
    if (!check) return;
    setBusy(true);
    setError("");
    try {
      await cancel({ id: check.id as Id<"checks"> });
    } catch (err) {
      setError(message(errorCode(err)));
    } finally {
      setBusy(false);
    }
  }

  async function onReview(questionId: string, action: "confirm" | "leaveUnresolved") {
    if (!check) return;
    setError("");
    try {
      await review({ check: check.id as Id<"checks">, questionId, action });
    } catch (err) {
      setError(message(errorCode(err)));
    }
  }

  const seekTo = (ms: number) => setSeekRequest({ ms, n: Date.now() });

  async function createLink() {
    if (!check) return;
    setPassBusy(true);
    setPassError("");
    setShareNote("");
    try {
      const res = await issuePass({ check: check.id as Id<"checks"> });
      const url = `${window.location.origin}/p/#${res.token}`;
      setLink({ url, expiresAt: res.expiresAt });
      setCopied(false);
      setCopyFailed(false);
      setPreviewOpen(false);
      setConfirmRevoke(false);
    } catch (err) {
      setPassError(message(errorCode(err), "Could not create a private link. Try again."));
    } finally {
      setPassBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setCopyFailed(false);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyFailed(true);
      const el = linkInput.current;
      if (el) {
        el.focus();
        el.select();
      }
    }
  }

  async function shareLink() {
    if (!link) return;
    setShareNote("");
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Called-Ahead Pass — Ask the Kitchen",
          text: "Private Called-Ahead Pass. Anyone with the link can read it until it expires. This records a past conversation, not a guarantee.",
          url: link.url,
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (name !== "AbortError") setShareNote("Sharing isn’t available right now. Copy the link above instead.");
      }
      return;
    }
    setShareNote("This browser can’t open the share sheet. Copy the link above instead.");
  }

  async function revokeLink() {
    if (!check) return;
    setPassBusy(true);
    setPassError("");
    try {
      await revokePass({ check: check.id as Id<"checks"> });
      setLink(null);
      setConfirmRevoke(false);
      setShareNote("Link revoked. Anyone holding it can no longer open it.");
    } catch (err) {
      setPassError(message(errorCode(err), "Could not revoke the link. Try again."));
    } finally {
      setPassBusy(false);
    }
  }

  const renderPassCard = () => {
    if (!isOwner || !["complete", "partial"].includes(check.stage)) return null;
    if (passPreview === undefined) {
      return (
        <section className="pass-card" aria-label="Called-Ahead Pass">
          <div className="pass-share">
            <h2 className="pass-title">Called-Ahead Pass</h2>
            <p className="hint" role="status">Preparing the private pass…</p>
            <div className="skeleton-line mid" aria-hidden="true" />
          </div>
        </section>
      );
    }
    if (!passPreview) return null;
    if (passExpired) {
      return (
        <section className="pass-card" aria-labelledby="pass-heading">
          <div className="pass-share">
            <h2 id="pass-heading" className="pass-title">Called-Ahead Pass</h2>
            <p className="hint">The two-hour pass window after the call ended has passed. A new call is required to create a fresh pass.</p>
          </div>
        </section>
      );
    }
    const ready = !!passPreview.ready;
    const hasActiveLink = !!passPreview.hasActiveLink;
    return (
      <section className="pass-card" aria-labelledby="pass-heading">
        <div className="pass-share">
          <h2 id="pass-heading" className="pass-title">Called-Ahead Pass</h2>
          {link ? (
            <>
              <div className="share-field">
                <input
                  ref={linkInput}
                  className="share-input"
                  readOnly
                  aria-label="Private pass link"
                  value={link.url}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" className="btn-copy" onClick={() => void copyLink()}>
                  <Copy size={14} strokeWidth={1.75} />
                  <span>{copied ? "Copied" : "Copy link"}</span>
                </button>
              </div>
              {copyFailed ? (
                <p className="hint" role="status">Copy didn’t work here. The link above is selected; copy it manually.</p>
              ) : null}
              <div className="pass-actions">
                {typeof navigator.share === "function" ? (
                  <button type="button" className="btn-outline" onClick={() => void shareLink()}>
                    <Share2 size={14} strokeWidth={1.75} /> Share link
                  </button>
                ) : null}
                <button type="button" className="btn-primary" onClick={() => void createLink()} disabled={passBusy || !ready}>
                  {passBusy ? "Creating…" : "Create new link"}
                </button>
              </div>
            </>
          ) : hasActiveLink ? (
            <>
              <p className="hint">
                A private link is active until {passPreview.expiresAt ? formatWhen(passPreview.expiresAt, passPreview.timezone) : "expiry"}.
                For safety it is shown only once when created.
              </p>
              <div className="pass-actions">
                <button type="button" className="btn-primary" onClick={() => void createLink()} disabled={passBusy || !ready}>
                  {passBusy ? "Creating…" : "Create new link"}
                </button>
                <button type="button" className="btn-outline" onClick={() => setPreviewOpen(true)}>Preview pass</button>
              </div>
            </>
          ) : (
            <>
              <p className="hint" style={{ marginBottom: 12 }}>
                Look at the exact redacted pass before creating a link. Nothing is shared until you create one.
              </p>
              <button
                type="button"
                className="btn-primary btn-block"
                onClick={() => setPreviewOpen(true)}
                disabled={!ready}
              >
                Preview Called-Ahead Pass
              </button>
              {!ready ? <p className="hint" style={{ marginTop: 8 }}>{passReasonText(passPreview.reason)}</p> : null}
            </>
          )}
          {passError ? <p className="error" role="alert">{passError}</p> : null}
          {shareNote ? <p className="hint" role="status">{shareNote}</p> : null}
          {confirmRevoke ? (
            <div className="notice notice--warn" role="alertdialog" aria-label="Confirm revoke">
              <p><strong>Revoke this link?</strong> Anyone holding it will immediately lose access. A screenshot already taken cannot be erased.</p>
              <div className="actions">
                <button type="button" className="btn-destructive" onClick={() => void revokeLink()} disabled={passBusy}>
                  {passBusy ? "Revoking…" : "Revoke link"}
                </button>
                <button type="button" className="btn-link" onClick={() => setConfirmRevoke(false)} disabled={passBusy}>Keep link</button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="pass-privacy">
          <p className="privacy-note">
            <Shield size={13} strokeWidth={1.75} />
            <span>
              Anyone with the link can read it until it expires. The pass expires two hours after the call ended and cannot be extended by reissuing.
            </span>
          </p>
          {link || hasActiveLink ? (
            <button type="button" className="btn-revoke" onClick={() => setConfirmRevoke(true)} disabled={passBusy}>
              Revoke link
            </button>
          ) : null}
        </div>
      </section>
    );
  };

  return (
    <>
      <section className="check-band">
        <header className="sheet check-header">
          <p className="eyebrow">Check</p>
          <h1 className="check-title">{check.branchName}</h1>
          <div className="meta-row">
            <span>{check.branchAddress} · {check.timezone}</span>
            <span className="meta-sep" aria-hidden="true">|</span>
            <span className="meta-phase"><PhaseLine stage={check.stage} /></span>
            <span className="meta-sep" aria-hidden="true">|</span>
            <span>Topics: {check.targets.map((t: string) => TARGET_LABELS[t as Target]).join(", ") || "none yet"}</span>
          </div>
          {check.branchMatchStatus === "rehearsal" ? (
            <div className="rehearsal-notice" role="note">
              <strong>Technical rehearsal</strong> · the person answering is a consenting simulated staff member, <strong>not a restaurant.</strong> This run is not restaurant validation and cannot be published as proof.
            </div>
          ) : null}
          {!isOwner ? (
            <div className="rehearsal-notice" role="note">
              You are collaborating as an editor. Only the household owner can start calls, listen to audio, review quotes or create a pass.
            </div>
          ) : null}
        </header>
      </section>

      <main className="sheet check-main">
        {error ? <p className="error" role="alert">{error}</p> : null}

        {check.stage === "analyzing" ? (
          <section className="panel state-panel" role="status">
            <p className="eyebrow">Reading the menu</p>
            <h2 className="page-title">Reading the menu…</h2>
            <p className="lead">Returning to the menu steps in a moment.</p>
            <div className="skeleton-line mid" aria-hidden="true" />
            <div className="skeleton-line" aria-hidden="true" />
          </section>
        ) : null}

        {["draft"].includes(check.stage) ? (
          <section className="panel state-panel">
            <p className="eyebrow">Draft</p>
            <h2 className="page-title">No menu questions yet.</h2>
            <p className="lead">Bring a menu photo or a registered menu URL to prepare questions.</p>
            <div className="actions"><Link className="btn-primary" to="/new">Back to the menu steps</Link></div>
          </section>
        ) : null}

        {/* Plan */}
        {isPlanPhase && check.questions.length > 0 ? (
          <div className="workspace">
            <div className="reading-col">
              <div className="section-head">
                <h2 className="section-title">Review what we’ll ask</h2>
              </div>
              <p className="section-lead">
                <strong>Before any questions, the caller says:</strong> “{CONSENT_PROMPT}”
              </p>
              {items.map((dish: any, di: number) => (
                <article key={dish.id} className="dish-group" aria-label={`Dish ${String(di + 1).padStart(2, "0")}: ${dish.label}`}>
                  <div className="index-rail" aria-hidden="true">
                    <span className="index-num">{String(di + 1).padStart(2, "0")}</span>
                  </div>
                  <div className="dish-stack">
                    <div className="qa-card">
                      <div className="question-band">
                        <div className="dish-name-row">
                          <h3 className="dish-name">{dish.label}</h3>
                          {dish.snippet ? <span className="axis-label">Menu excerpt</span> : null}
                        </div>
                        {dish.snippet ? <p className="hint">“{dish.snippet}”</p> : null}
                      </div>
                    </div>
                    {check.questions.filter((q: any) => q.item === dish.id).map((q: any) => (
                      <div key={q.id} className="qa-card">
                        <div className="question-band">
                          <span className="axis-label axis-label--solo">{q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact"}</span>
                          <p className="question-text">{q.text}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </div>

            <aside className="sidebar">
              <div className="panel side-block">
                <h2 className="section-title">Approve the call</h2>
                {check.branchMatchStatus === "matched" ? (
                  <p className="hint" style={{ marginBottom: 10 }}>
                    Branch matched {check.branchMatchedAt ? new Date(check.branchMatchedAt).toLocaleString() : ""}. Matching expires after 15 minutes; re-read the menu if stale.
                  </p>
                ) : null}
                {!isOwner ? (
                  <p className="hint">Only the household owner can approve a call.</p>
                ) : activePermits.length === 0 ? (
                  <p className="hint">
                    Calling is not enabled for this branch right now. A founder-granted permit and a scheduled slot are required. You can still review these questions and ask them yourself.
                  </p>
                ) : (
                  <>
                    <div className="field">
                      <label className="field-label" htmlFor="grant">Authorized calling slot</label>
                      <select id="grant" value={selectedGrant} onChange={(e) => setGrant(e.target.value)}>
                        {activePermits.map((p: any) => (
                          <option key={p.grant} value={p.grant}>
                            Slot opens until {new Date(p.expiresAt).toLocaleString()}
                          </option>
                        ))}
                      </select>
                    </div>
                    <CheckRow label="I have read this exact question plan and understand this places one AI phone call to the branch." checked={readPlan} onChange={setReadPlan} />
                    <CheckRow label="I agree the selected topics and questions may be shared with this restaurant." checked={shareConsent} onChange={setShareConsent} />
                    <p className="hint" style={{ marginTop: 10 }}>
                      One call. Staff may decline. Recording and transcription start only after the staff member presses 1. After pressing 1, they answer each question once it finishes; pressing 9 or saying stop ends it.
                    </p>
                    <div className="side-actions">
                      <button type="button" className="btn-primary" disabled={busy || !readPlan || !shareConsent || !selectedGrant} onClick={() => void onApprove()}>
                        {busy ? "Requesting call…" : `Approve & call ${check.branchName}`}
                      </button>
                    </div>
                    {busy || !readPlan || !shareConsent || !selectedGrant ? (
                      <p className="hint" style={{ marginTop: 8 }}>
                        {busy ? "Sending the request…" : !selectedGrant ? "Choose an authorized calling slot." : "Tick both statements to enable the call."}
                      </p>
                    ) : null}
                  </>
                )}
                {check.stage === "scheduled" ? (
                  <>
                    <p className="hint" style={{ marginTop: 10 }}>Call is scheduled; waiting for the worker to claim it.</p>
                    <div className="side-actions">
                      <button type="button" className="btn-outline" onClick={() => void onStop()} disabled={busy}>Cancel request</button>
                    </div>
                  </>
                ) : null}
              </div>
            </aside>
          </div>
        ) : null}

        {/* Call phase */}
        {isCallPhase ? (
          <div className="workspace">
            <div className="reading-col">
              <div className="section-head">
                <h2 className="section-title">Call in progress</h2>
              </div>
              <p className="section-lead">
                {check.stage === "scheduled" ? "Request received" : null}
                {check.stage === "dialing" ? "Dialing" : null}
                {check.stage === "awaitingKey" ? "Waiting for recording consent" : null}
                {check.stage === "interviewing" ? "Asking questions" : null}
                {check.stage === "indexing" ? "Call ended · preparing notes" : null}
              </p>
              <div className="panel">
                {check.captureConsentAt ? (
                  <p className="hint">Recording and transcription agreed by keypad at {new Date(check.captureConsentAt).toLocaleTimeString()}.</p>
                ) : check.stage !== "indexing" ? (
                  <p className="hint">No audio is recorded, transcribed or shown until the staff member presses 1.</p>
                ) : null}
                <div style={{ marginTop: 18 }}>
                  {check.questions.map((q: any) => (
                    <div key={q.id} className="qa-card" style={{ borderTop: "1px solid var(--rule-transcript)" }}>
                      <div className="question-band" style={{ borderRadius: 3 }}>
                        <span className="axis-label axis-label--solo">{dishLabel(q.item)} · {q.axis === "ingredients" ? "Ingredients" : "Shared equipment"}</span>
                        <p className="question-text">{q.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
                {isOwner && check.turns.length > 0 ? (
                  <section className="live-turns">
                    <h3>Unreviewed transcript</h3>
                    <p className="hint">Finalized staff turns only; not reviewed and not results.</p>
                    <ol>
                      {check.turns.map((t: any) => (
                        <li key={t.seq}>
                          <span className="turn-speaker">Staff</span>
                          <span>{t.finalText}</span>
                          <span className="turn-time tabular">{fmt(t.startMs)}</span>
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : null}
              </div>
            </div>
            <aside className="sidebar">
              <div className="panel side-block">
                <h2 className="section-title">Keep control</h2>
                <p className="hint">Updates pause if the connection drops. Reopen this page; do not start another call.</p>
                <div className="side-actions">
                  <button type="button" className="btn-destructive" disabled={busy} onClick={() => void onStop()}>
                    {busy ? "Stopping…" : "Stop call"}
                  </button>
                </div>
                <p className="hint" style={{ marginTop: 10 }}>Stopping cancels this call. Staff can press 9 at any time to decline or withdraw.</p>
              </div>
            </aside>
          </div>
        ) : null}

        {/* Review phase */}
        {isReviewPhase ? (
          <div className="workspace">
            <div className="reading-col">
              <section aria-labelledby="what-staff-said">
                <div className="section-head">
                  <h2 id="what-staff-said" className="section-title">What staff said</h2>
                  {isOwner && hasAudio ? <a href="#call-player" className="jump-audio">Listen to the call</a> : null}
                </div>
                <p className="section-lead">Staff statements from this call only. Ingredients and preparation can change. Confirm again at the table.</p>

                {check.stage === "indexing" ? (
                  <div className="panel" role="status">
                    <p className="hint">Preparing notes from the call…</p>
                    <div className="skeleton-line mid" aria-hidden="true" />
                    <div className="skeleton-line" aria-hidden="true" />
                  </div>
                ) : null}
                {check.stage === "reviewAudio" && check.evidence.length === 0 ? (
                  <p className="notice notice--warn">Notes unavailable: no quotes could be prepared for this call. You can still read the questions and ask them yourself.</p>
                ) : null}

                {items.map((dish: any, di: number) => {
                  const dishQuestions = check.questions.filter((q: any) => q.item === dish.id);
                  return (
                    <article key={dish.id} className="dish-group" aria-label={`Dish ${String(di + 1).padStart(2, "0")}: ${dish.label}`}>
                      <div className="index-rail" aria-hidden="true">
                        <span className="index-num">{String(di + 1).padStart(2, "0")}</span>
                      </div>
                      <div className="dish-stack">
                        {dishQuestions.map((q: any, qi: number) => {
                          const ev: any = evidenceByQuestion.get(q.id);
                          const state = ev?.state ?? "waiting";
                          const turnsForEv = (ev?.turnIds ?? [])
                            .map((seq: number) => check.turns.find((t: any) => t.seq === seq))
                            .filter(Boolean);
                          const axisText = q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact";
                          return (
                            <div key={q.id} className="qa-card">
                              <div className="question-band">
                                {qi === 0 ? (
                                  <div className="dish-name-row">
                                    <h3 className="dish-name">{dish.label}</h3>
                                    <span className="axis-label">{axisText}</span>
                                  </div>
                                ) : (
                                  <span className="axis-label axis-label--solo">{axisText}</span>
                                )}
                                <p className="question-text">{q.text}</p>
                              </div>
                              <div className="answer-body">
                                <p className={`staff-state state-${state}`}>{EVIDENCE_LABEL[state] ?? state}</p>
                                {state === "candidate" || state === "staffSaid" ? (
                                  ev?.quote ? <blockquote className="staff-quote">“{ev.quote}”</blockquote> : null
                                ) : null}
                                {state === "conflict" ? (
                                  <ul className="conflict-list">
                                    {turnsForEv.map((t: any) => (
                                      <li key={t.seq}>
                                        “{t.finalText}”<span className="turn-meta">Staff · {fmt(t.startMs)}</span>
                                      </li>
                                    ))}
                                  </ul>
                                ) : null}
                                {state === "candidate" && isOwner ? (
                                  <div className="review-actions">
                                    <button type="button" className="btn-primary" onClick={() => void onReview(q.id, "confirm")}>Matches the audio</button>
                                    <button type="button" className="btn-link" onClick={() => void onReview(q.id, "leaveUnresolved")}>Leave unresolved</button>
                                  </div>
                                ) : null}
                                {state === "unresolved" && isOwner && check.stage === "reviewAudio" ? (
                                  <p className="review-hint">This question stays unresolved for the pass.</p>
                                ) : null}
                              </div>
                              {turnsForEv.length > 0 && isOwner && hasAudio ? (
                                <div className="listen-band">
                                  <button type="button" className="listen-btn tabular" onClick={() => seekTo(turnsForEv[0].startMs)}>
                                    <Volume2 size={13} strokeWidth={1.75} />
                                    <span>Listen from {fmt(turnsForEv[0].startMs)}</span>
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </article>
                  );
                })}

                {renderPassCard()}
              </section>
            </div>

            <aside className="sidebar" id="call-player">
              {isOwner && hasAudio ? (
                <AudioReview checkId={check.id} turns={check.turns} seekRequest={seekRequest} />
              ) : (
                <div className="panel">
                  <h2 className="player-title">Audio</h2>
                  <p className="hint">{hasAudio ? "Audio review is available to the household owner only." : "Audio is not available for this call."}</p>
                </div>
              )}
              {isOwner && check.stage === "reviewAudio" ? (
                <div className="aside-note" style={{ marginTop: 14 }}>
                  <p>Review every candidate quote above. Once nothing is left to review, the pass can be prepared if at least one answer was confirmed.</p>
                </div>
              ) : null}
              {isOwner && ["complete", "partial"].includes(check.stage) ? (
                <div className="aside-note" style={{ marginTop: 14 }}>
                  <p>Reviewed words and gaps are ready for the pass. Old audio still follows the 24-hour retention window.</p>
                </div>
              ) : null}
            </aside>
          </div>
        ) : null}

        {/* Terminal without review view */}
        {isTerminal && !["complete", "partial"].includes(check.stage) ? (
          <div className="workspace">
            <div className="reading-col">
              <div className="panel state-panel" style={{ maxWidth: "none" }}>
                <p className="eyebrow">Call outcome · {phaseLabel(check.stage)}</p>
                <h2 className="page-title" style={{ fontSize: 28, lineHeight: 34 }}>This call did not produce staff answers</h2>
                <p className="lead" style={{ marginTop: 10 }}>
                  {check.stage === "refused" ? "Staff declined or did not give recording consent. Nothing from the call was kept." : null}
                  {check.stage === "withdrawn" ? "Call withdrawn. Nothing from the call was kept and this line is suppressed." : null}
                  {check.stage === "cancelled" ? "You cancelled this request before any answers were recorded." : null}
                  {check.stage === "failed" ? "The call could not be completed. No automatic retry is made." : null}
                  {check.stage === "noAnswer" ? "No one answered. No automatic retry is made." : null}
                  {check.stage === "expired" ? "This check expired." : null}
                </p>
                <p className="hint" style={{ marginTop: 10 }}>
                  Remaining questions are listed above; ask them yourself at the restaurant. A new check with a fresh menu and approval is required to call again.
                </p>
                <div className="actions"><Link className="btn-primary" to="/new">Start a new check</Link></div>
              </div>
            </div>
          </div>
        ) : null}
      </main>

      {previewOpen && passPreview ? (
        <div
          className="modal-scrim"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !passBusy) setPreviewOpen(false);
          }}
        >
          <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="pass-preview-title">
            <div className="modal-head">
              <div>
                <p className="eyebrow" style={{ color: "var(--muted)", marginBottom: 4 }}>Preview · not shared yet</p>
                <h2 id="pass-preview-title">Called-Ahead Pass</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="Close preview" onClick={() => setPreviewOpen(false)} disabled={passBusy}>
                <X size={18} strokeWidth={1.75} />
              </button>
            </div>
            <div className="modal-body">
              <PassView data={passPreview as unknown as PassData} embedded />
              <p className="hint" style={{ marginTop: 14 }}>
                This is the exact recipient view: no audio, transcript, account details or internal IDs. Anyone with the link can read it until it expires. Expiry cannot erase a screenshot.
              </p>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn-link" onClick={() => setPreviewOpen(false)} disabled={passBusy}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => void createLink()} disabled={passBusy || !passPreview.ready}>
                {passBusy ? "Creating link…" : passPreview.hasActiveLink ? "Replace with new link" : "Create private link"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
