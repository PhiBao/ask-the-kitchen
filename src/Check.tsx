import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Link, useParams } from "react-router";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { TARGET_LABELS, type Target } from "../shared/domain";
import { CONSENT_PROMPT } from "../shared/questions";
import { AudioReview, fmt } from "./Audio";
import { CheckRow, PhaseLine, Sheet } from "./Sheet";

const ERROR_TEXT: Record<string, string> = {
  forbidden: "Calling is not enabled: this pilot needs the founder-permitted operator, an active written grant and an open scheduled slot.",
  invalid: "That action is not valid for this check right now.",
  stale: "The plan changed. Reload and review again — approval requires the current plan.",
  closed: "That restaurant's scheduled calling window is closed or almost over.",
  limit: "The pilot call limit has been reached or this branch already had a call in the last 24 hours.",
  consentRequired: "Confirm both consent statements first.",
  notFound: "This check is not available.",
};

function message(code: string | undefined): string {
  return (code && ERROR_TEXT[code]) || "Something went wrong. Try again.";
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

export function CheckPage() {
  const { id } = useParams();
  const check = useQuery(api.checks.get, id ? { id: id as Id<"checks"> } : "skip");
  const permits = useQuery(api.pilot.myPermit, check && check.isOwner ? { home: check.homeId } : "skip");
  const authorize = useMutation(api.checks.authorize);
  const cancel = useMutation(api.checks.cancel);
  const review = useMutation(api.evidence.review);

  const [grant, setGrant] = useState("");
  const [readPlan, setReadPlan] = useState(false);
  const [shareConsent, setShareConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seekRequest, setSeekRequest] = useState<{ ms: number; n: number } | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!check) return;
    const t = window.setTimeout(() => setExpired(Date.now() > check.expiresAt), Math.max(0, check.expiresAt - Date.now()) + 50);
    return () => window.clearTimeout(t);
  }, [check]);

  if (!id) return <p>Missing check id.</p>;
  if (check === undefined) return <p role="status">Loading check…</p>;
  if (check === null) {
    return (
      <div className="page">
        <h1 className="page-title">This check isn’t available.</h1>
        <p><Link to="/new">Start a new check</Link></p>
      </div>
    );
  }
  if (expired) {
    return (
      <div className="page">
        <h1 className="page-title">This check has expired.</h1>
        <p>Drafts expire after 24 hours. Start a new check to ask again.</p>
      </div>
    );
  }

  const activePermits = (permits ?? []).filter((p) => p.expiresAt > Date.now());
  const selectedGrant = grant || (activePermits[0]?.grant ?? "");
  const isPlanPhase = ["review", "draft", "analyzing", "scheduled"].includes(check.stage);
  const isCallPhase = ["scheduled", "dialing", "awaitingKey", "interviewing", "indexing", "audioReceived"].includes(check.stage);
  const isReviewPhase = ["indexing", "reviewAudio", "complete", "partial"].includes(check.stage);
  const isTerminal = ["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"].includes(check.stage);
  const evidenceByQuestion = new Map(check.evidence.map((e: any) => [e.questionId, e]));
  const items = check.menu.filter((m) => check.chosen.includes(m.id));
  const dishLabel = (itemId: number) => items.find((m) => m.id === itemId)?.label ?? `Dish ${itemId}`;

  async function onApprove() {
    if (!check || !selectedGrant) return;
    setBusy(true);
    setError("");
    try {
      await authorize({
        id: check.id,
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
      await cancel({ id: check.id });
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
      await review({ check: check.id, questionId, action });
    } catch (err) {
      setError(message(errorCode(err)));
    }
  }

  return (
    <div className="page">
      <header className="check-header">
        <p className="eyebrow">Check</p>
        <h1 className="page-title">{check.branchName}</h1>
        <p className="lead">{check.branchAddress} · {check.timezone}</p>
        <PhaseLine stage={check.stage} />
        <p className="hint">Topics: {check.targets.map((t) => TARGET_LABELS[t as Target]).join(", ") || "none yet"}</p>
        {check.branchMatchStatus === "rehearsal" ? (
          <p className="notice">Technical rehearsal · the person answering is a consenting simulated staff member, not a restaurant. This run is not restaurant validation and cannot be published as proof.</p>
        ) : null}
        {check.isOwner ? null : <p className="hint">You are collaborating as an editor. Only the owner can start calls, listen to audio or review quotes.</p>}
      </header>

      {error ? <p className="error" role="alert">{error}</p> : null}

      {check.stage === "analyzing" ? (
        <Sheet><p role="status">Reading the menu…</p></Sheet>
      ) : null}
      {["draft"].includes(check.stage) ? (
        <Sheet>
          <p>No menu questions yet.</p>
          <p><Link to="/new">Back to the menu steps</Link></p>
        </Sheet>
      ) : null}

      {/* Plan */}
      {isPlanPhase && check.questions.length > 0 ? (
        <div className="doc-grid">
          <Sheet title="Review what we’ll ask">
            <h2 className="section-title">Review what we’ll ask</h2>
            <p className="notice">
              <strong>Before any questions, the caller says:</strong> “{CONSENT_PROMPT}”
            </p>
            {items.map((dish, di) => (
              <section key={dish.id} className="dish-block">
                <h3 className="dish-title">
                  <span className="margin-number">{String(di + 1).padStart(2, "0")}</span> {dish.label}
                </h3>
                {dish.snippet ? <p className="hint">Menu excerpt: “{dish.snippet}”</p> : null}
                {check.questions
                  .filter((q) => q.item === dish.id)
                  .map((q) => (
                    <div key={q.id} className="question-row">
                      <p className="question-axis">{q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact"}</p>
                      <p className="question-text">{q.text}</p>
                    </div>
                  ))}
              </section>
            ))}
          </Sheet>

          <aside className="side">
            <h2 className="section-title">Approve the call</h2>
            {check.branchMatchStatus === "matched" ? (
              <p className="hint">Branch matched {check.branchMatchedAt ? new Date(check.branchMatchedAt).toLocaleString() : ""}. Matching expires after 15 minutes; re-read the menu if stale.</p>
            ) : null}
            {!check.isOwner ? (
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
                    {activePermits.map((p) => (
                      <option key={p.grant} value={p.grant}>
                        Slot opens until {new Date(p.expiresAt).toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>
                <CheckRow label="I have read this exact question plan and understand this places one AI phone call to the branch." checked={readPlan} onChange={setReadPlan} />
                <CheckRow label="I agree the selected topics and questions may be shared with this restaurant." checked={shareConsent} onChange={setShareConsent} />
                <p className="hint">One call. Staff may decline. Recording and transcription start only after the staff member presses 1. After pressing 1, they answer each question once it finishes; pressing 9 or saying stop ends it.</p>
                <button type="button" className="btn-primary" disabled={busy || !readPlan || !shareConsent || !selectedGrant} onClick={() => void onApprove()}>
                  {busy ? "Requesting call…" : `Approve & call ${check.branchName}`}
                </button>
              </>
            )}
            {check.stage === "scheduled" ? (
              <p className="hint">Call is scheduled; waiting for the worker to claim it.</p>
            ) : null}
            {check.stage === "scheduled" ? (
              <button type="button" className="btn-link" onClick={() => void onStop()}>Cancel request</button>
            ) : null}
          </aside>
        </div>
      ) : null}

      {/* Call phase */}
      {isCallPhase ? (
        <div className="doc-grid">
          <Sheet title="Call in progress">
            <h2 className="section-title">Call in progress</h2>
            <p className="lead">
              {check.stage === "scheduled" ? "Request received" : null}
              {check.stage === "dialing" ? "Dialing" : null}
              {check.stage === "awaitingKey" ? "Waiting for recording consent" : null}
              {check.stage === "interviewing" ? "Asking questions" : null}
              {check.stage === "indexing" ? "Call ended · preparing notes" : null}
            </p>
            {check.captureConsentAt ? (
              <p className="hint">Recording and transcription agreed by keypad at {new Date(check.captureConsentAt).toLocaleTimeString()}.</p>
            ) : check.stage !== "indexing" ? (
              <p className="hint">No audio is recorded, transcribed or shown until the staff member presses 1.</p>
            ) : null}
            {check.questions.map((q) => (
              <div key={q.id} className="question-row">
                <p className="question-axis">{dishLabel(q.item)} · {q.axis === "ingredients" ? "Ingredients" : "Shared equipment"}</p>
                <p className="question-text">{q.text}</p>
              </div>
            ))}
            {check.isOwner && check.turns.length > 0 ? (
              <section className="live-turns">
                <h3 className="section-title">Unreviewed transcript</h3>
                <p className="hint">Finalized staff turns only; not reviewed and not results.</p>
                <ol>
                  {check.turns.map((t: any) => (
                    <li key={t.seq}><span className="turn-speaker">Staff</span> <span className="turn-text">{t.finalText}</span> <span className="hint tabular">{fmt(t.startMs)}</span></li>
                  ))}
                </ol>
              </section>
            ) : null}
          </Sheet>
          <aside className="side">
            <h2 className="section-title">Keep control</h2>
            <p className="hint">Updates pause if the connection drops. Reopen this page; do not start another call.</p>
            <button type="button" className="btn-destructive" disabled={busy} onClick={() => void onStop()}>
              {busy ? "Stopping…" : "Stop call"}
            </button>
            <p className="hint">Stopping cancels this call. Staff can press 9 at any time to decline or withdraw.</p>
          </aside>
        </div>
      ) : null}

      {/* Review phase */}
      {isReviewPhase ? (
        <div className="doc-grid">
          <Sheet title="What staff said">
            <h2 className="section-title">What staff said</h2>
            <p className="lead">Staff statements from this call only. Ingredients and preparation can change. Confirm again at the table.</p>
            {check.stage === "indexing" ? <p role="status">Preparing notes from the call…</p> : null}
            {check.stage === "reviewAudio" && check.evidence.length === 0 ? (
              <p className="notice">Notes unavailable: no quotes could be prepared for this call. You can still read the questions and ask them yourself.</p>
            ) : null}
            {items.map((dish, di) => (
              <section key={dish.id} className="dish-block">
                <h3 className="dish-title">
                  <span className="margin-number">{String(di + 1).padStart(2, "0")}</span> {dish.label}
                </h3>
                {check.questions
                  .filter((q) => q.item === dish.id)
                  .map((q) => {
                    const ev: any = evidenceByQuestion.get(q.id);
                    const state = ev?.state ?? "waiting";
                    const turnsForEv = (ev?.turnIds ?? [])
                      .map((seq: number) => check.turns.find((t: any) => t.seq === seq))
                      .filter(Boolean);
                    return (
                      <div key={q.id} className="evidence-row">
                        <p className="question-axis">{q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact"}</p>
                        <p className="question-text">{q.text}</p>
                        <p className={`evidence-state state-${state}`}>{EVIDENCE_LABEL[state] ?? state}</p>
                        {state === "candidate" || state === "staffSaid" ? (
                          ev?.quote ? <blockquote className="staff-quote">“{ev.quote}”</blockquote> : null
                        ) : null}
                        {state === "conflict" ? (
                          <ul className="plain-list">
                            {turnsForEv.map((t: any) => (
                              <li key={t.seq}><span className="turn-speaker">Staff</span> <span className="turn-text">{t.finalText}</span> <span className="hint tabular">{fmt(t.startMs)}</span></li>
                            ))}
                          </ul>
                        ) : null}
                        {turnsForEv.length > 0 && check.isOwner && check.hasAudio ? (
                          <button type="button" className="btn-link tabular" onClick={() => setSeekRequest({ ms: turnsForEv[0].startMs, n: Date.now() })}>
                            Listen from {fmt(turnsForEv[0].startMs)}
                          </button>
                        ) : null}
                        {state === "candidate" && check.isOwner ? (
                          <div className="review-actions">
                            <button type="button" className="btn-primary" onClick={() => void onReview(q.id, "confirm")}>Matches the audio</button>
                            <button type="button" className="btn-link" onClick={() => void onReview(q.id, "leaveUnresolved")}>Leave unresolved</button>
                          </div>
                        ) : null}
                        {state === "unresolved" && check.isOwner && check.stage === "reviewAudio" ? (
                          <p className="hint">This question stays unresolved for the pass.</p>
                        ) : null}
                      </div>
                    );
                  })}
              </section>
            ))}
          </Sheet>
          <aside className="side">
            {check.isOwner && check.hasAudio ? (
              <>
                <h2 className="section-title">Listen to the call</h2>
                <AudioReview checkId={check.id} turns={check.turns} seekRequest={seekRequest} />
              </>
            ) : (
              <>
                <h2 className="section-title">Audio</h2>
                <p className="hint">{check.hasAudio ? "Audio review is available to the household owner only." : "Audio is not available for this call."}</p>
              </>
            )}
            {check.stage === "reviewAudio" ? (
              <p className="hint">A private Called-Ahead Pass can be created after this review step is completed on the check page.</p>
            ) : null}
          </aside>
        </div>
      ) : null}

      {/* Terminal without review view */}
      {isTerminal && !["complete", "partial"].includes(check.stage) ? (
        <Sheet>
          <h2 className="section-title">This call did not produce staff answers</h2>
          <p>
            {check.stage === "refused" ? "Staff declined or did not give recording consent. Nothing from the call was kept." : null}
            {check.stage === "withdrawn" ? "Call withdrawn. Nothing from the call was kept and this line is suppressed." : null}
            {check.stage === "cancelled" ? "You cancelled this request before any answers were recorded." : null}
            {check.stage === "failed" ? "The call could not be completed. No automatic retry is made." : null}
            {check.stage === "noAnswer" ? "No one answered. No automatic retry is made." : null}
            {check.stage === "expired" ? "This check expired." : null}
          </p>
          <p>Remaining questions are listed above; ask them yourself at the restaurant. A new check with a fresh menu and approval is required to call again.</p>
          <p><Link to="/new">Start a new check</Link></p>
        </Sheet>
      ) : null}
    </div>
  );
}
