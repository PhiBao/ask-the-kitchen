import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { TARGETS, TARGET_LABELS, type Target } from "../shared/domain";
import { buildQuestions, type MenuItem, type PlannedQuestion } from "../shared/questions";
import { CheckRow } from "./Sheet";
import { formatWhen } from "./Pass";

const TOP_NINE = TARGETS.filter((t) => t !== "gluten");

const GUEST_ERROR: Record<string, string> = {
  limit: "Guest planning is busy or has reached its limit right now. Try again later, or start a private check.",
  invalidUrl: "That menu URL does not match the registered public menu for this branch.",
  notFound: "That branch is not available for guest planning right now.",
  scrapeUnavailable: "We could not fetch that registered menu right now. Try again in a moment.",
  menuUnreadable: "That menu could not be read right now. Try again in a moment.",
  modelUnavailable: "The menu reader is unavailable right now. Try again in a moment.",
  consentRequired: "Confirm the adult and temporary-processing statement first.",
  unavailable: "Guest planning is unavailable right now. Try again in a moment.",
};

function fmtOffset(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

type ReleaseSummary = {
  releaseRef: string;
  branchName: string;
  calledAt: number;
  publishedAt: number;
  expiresAt: number;
};

type Snapshot = {
  branch: { name: string; address: string };
  calledAt: number;
  timezone: string;
  topics: string[];
  dishes: Array<{
    label: string;
    excerpt?: string;
    questions: Array<{
      axis: "ingredients" | "equipment";
      text: string;
      state: "staffSaid" | "unresolved" | "conflict";
      quote?: string;
      atMs?: number;
    }>;
  }>;
};

function ReleaseView({ data, summary }: { data: Snapshot; summary: ReleaseSummary }) {
  const open = data.dishes.flatMap((d) => d.questions.filter((q) => q.state !== "staffSaid").map((q) => ({ dish: d.label, q })));
  return (
    <article className="panel" aria-label="Published call">
      <p className="eyebrow" style={{ color: "var(--muted)", marginBottom: 6 }}>Previously recorded · not a live call</p>
      <h2 className="section-title" style={{ color: "var(--ink)", marginBottom: 6 }}>{data.branch.name}</h2>
      <p className="hint">{data.branch.address} · {data.timezone}</p>
      <p className="hint" style={{ marginTop: 4 }}>
        Call: {formatWhen(data.calledAt, data.timezone)} · Published {new Date(summary.publishedAt).toLocaleDateString()} · Expires {formatWhen(summary.expiresAt, data.timezone)}
      </p>
      <p className="hint" style={{ marginTop: 4 }}>
        Topics: {data.topics.map((t) => TARGET_LABELS[t as Target] ?? t).join(", ")}
      </p>
      <div className="pass-rule" />

      {open.length > 0 ? (
        <>
          <h3 className="pass-section-title">Still open</h3>
          <ul className="pass-open-list">
            {open.map((o, i) => (
              <li key={`${o.dish}-${o.q.axis}-${i}`}>
                <p className="pass-open-dish">{o.dish} · {o.q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact"}</p>
                <p className="pass-open-q">{o.q.text}</p>
                <p className="pass-gap" style={{ marginTop: 4 }}>{o.q.state === "conflict" ? "Conflicting statements" : "Not answered or could not confirm"}</p>
              </li>
            ))}
          </ul>
          <div className="pass-rule" />
        </>
      ) : null}

      <h3 className="pass-section-title">What staff said</h3>
      {data.dishes.map((dish, di) => (
        <section className="pass-dish" key={`${dish.label}-${di}`}>
          <h4 className="pass-dish-name">{dish.label}</h4>
          {dish.excerpt ? <p className="hint" style={{ marginBottom: 8 }}>Menu excerpt: “{dish.excerpt}”</p> : null}
          {dish.questions.map((q, qi) => (
            <div className="pass-q" key={`${q.axis}-${qi}`}>
              <span className="axis-label">{q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact"}</span>
              <p className="pass-question">{q.text}</p>
              <p className="pass-answer-label">{q.state === "staffSaid" ? "Staff said" : q.state === "conflict" ? "Conflicting statements" : "Not answered or could not confirm"}</p>
              {q.state === "staffSaid" && q.quote ? (
                <blockquote className="pass-quote">“{q.quote}”{typeof q.atMs === "number" ? <span className="turn-meta" style={{ display: "block", marginTop: 4 }}>Staff · {fmtOffset(q.atMs)}</span> : null}</blockquote>
              ) : (
                <p className="pass-gap">{q.state === "conflict" ? "Conflicting statements were recorded and not resolved." : "Not answered or could not confirm on this call."}</p>
              )}
            </div>
          ))}
        </section>
      ))}
      <p className="pass-footer-note">
        This records a past conversation, not a guarantee. Audio is shown only when separately cleared; no raw private recording is served here.
      </p>
    </article>
  );
}

export function ProofPage() {
  const releases = useQuery(api.proof.list);
  const branches = useQuery(api.proof.publicBranches);
  const [selectedRef, setSelectedRef] = useState<string>("");
  const release = useQuery(api.proof.get, selectedRef ? { releaseRef: selectedRef } : "skip");

  useEffect(() => {
    if (!selectedRef && releases && releases.length > 0) setSelectedRef(releases[0].releaseRef);
  }, [releases, selectedRef]);

  const [branchSlug, setBranchSlug] = useState("");
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [guestError, setGuestError] = useState("");
  const [menu, setMenu] = useState<MenuItem[] | null>(null);
  const [branchInfo, setBranchInfo] = useState<{ name: string; address: string; timezone: string; url: string } | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [savedNote, setSavedNote] = useState("");
  const [showPlan, setShowPlan] = useState(false);

  const selectedBranch = useMemo(() => branches?.find((b: any) => b.slug === branchSlug), [branches, branchSlug]);

  const questions: PlannedQuestion[] = useMemo(() => {
    if (!menu || chosen.length < 1 || targets.length < 1) return [];
    try {
      return buildQuestions(menu, chosen, targets);
    } catch {
      return [];
    }
  }, [menu, chosen, targets]);

  const summary: ReleaseSummary | undefined = releases?.find((r: ReleaseSummary) => r.releaseRef === selectedRef);

  async function requestMenu() {
    if (!selectedBranch) return;
    setBusy(true);
    setGuestError("");
    setSavedNote("");
    try {
      const base = (import.meta.env.VITE_CONVEX_SITE_URL as string | undefined) ?? "";
      const res = await fetch(`${base}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchSlug: selectedBranch.slug,
          url: selectedBranch.url,
          adultConfirm: adult,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setGuestError(GUEST_ERROR[data?.code] ?? "Could not make a plan from that menu right now. Try again in a moment.");
        return;
      }
      setMenu(data.menu as MenuItem[]);
      setBranchInfo(data.branch);
      setChosen([]);
      setTargets([]);
      setShowPlan(false);
      setAdult(false);
    } catch {
      setGuestError(GUEST_ERROR.unavailable);
    } finally {
      setBusy(false);
    }
  }

  const toggleTarget = (t: Target, on: boolean) => {
    setTargets((xs) => {
      if (on) {
        if (xs.includes(t) || xs.length >= 3) return xs;
        return [...xs, t];
      }
      return xs.filter((x) => x !== t);
    });
  };

  const chosenLabels = menu ? menu.filter((m) => chosen.includes(m.id)).map((m) => m.label) : [];

  return (
    <main className="sheet page-frame">
      <header className="page-head">
        <p className="eyebrow">Examples</p>
        <h1 className="page-title">Inspect a call or try a real menu</h1>
        <p className="lead">
          <a className="btn-link" href="#published">Read a published call</a>
          {" · "}
          <a className="btn-link" href="#plan">Plan questions from a menu</a>
        </p>
      </header>

      <div className="proof-grid">
        <section id="published" aria-labelledby="published-title">
          <div className="section-head">
            <h2 id="published-title" className="section-title">Read a published call</h2>
          </div>
          <p className="section-lead">Published examples are dated, separately consented and reviewed. Nothing here is a live call.</p>

          {releases === undefined ? (
            <div className="panel" role="status">
              <p className="hint">Loading published calls…</p>
              <div className="skeleton-line mid" aria-hidden="true" />
            </div>
          ) : releases.length === 0 ? (
            <div className="proof-empty">
              <h2>No calls published yet.</h2>
              <p>Nothing is shown here until a complete call is reviewed for publication and the restaurant has agreed to share those words.</p>
              <p>We never seed fictional testimony as an example. A public example appears only after a real call clears review.</p>
            </div>
          ) : (
            <>
              <div className="invite-row" style={{ marginTop: 0, marginBottom: 14 }}>
                {releases.map((r: ReleaseSummary) => (
                  <button
                    key={r.releaseRef}
                    type="button"
                    className={selectedRef === r.releaseRef ? "btn-primary" : "btn-outline"}
                    onClick={() => setSelectedRef(r.releaseRef)}
                  >
                    {r.branchName} · {new Date(r.calledAt).toLocaleDateString()}
                  </button>
                ))}
              </div>
              {release === undefined ? (
                <div className="panel" role="status"><p className="hint">Opening the published record…</p></div>
              ) : release === null ? (
                <div className="proof-empty">
                  <h2>That record isn’t available.</h2>
                  <p>It may have been withdrawn or expired. Choose another record or try a menu on the right.</p>
                </div>
              ) : summary ? (
                <ReleaseView data={release.snapshot as Snapshot} summary={summary} />
              ) : null}
            </>
          )}
        </section>

        <section id="plan" aria-labelledby="plan-title">
          <div className="section-head">
            <h2 id="plan-title" className="section-title">Plan questions from a menu</h2>
          </div>
          <p className="section-lead">Questions only. No restaurant is called. Choose a registered public menu, then pick dishes and topics to see the exact question sheet.</p>

          {!menu ? (
            <div className="panel">
              {guestError ? <p className="error" role="alert">{guestError}</p> : null}
              {branches === undefined ? (
                <p className="hint" role="status">Loading registered menus…</p>
              ) : branches.length === 0 ? (
                <p className="hint">No public menu is registered for guest planning yet. <a className="btn-link" href="/new?fresh=1">Start a private check</a> instead.</p>
              ) : (
                <>
                  <div className="field">
                    <label className="field-label" htmlFor="guest-branch">Registered restaurant menu</label>
                    <select id="guest-branch" value={branchSlug} onChange={(e) => { setBranchSlug(e.target.value); setGuestError(""); }}>
                      <option value="">Choose a branch</option>
                      {branches.map((b: any) => (
                        <option key={b.slug} value={b.slug}>{b.name} — {b.address}</option>
                      ))}
                    </select>
                  </div>
                  {selectedBranch ? (
                    <div className="field">
                      <span className="field-label">Exact registered menu URL</span>
                      <p><code>{selectedBranch.url}</code></p>
                      <p className="hint">Only this exact public URL can be read. No upload, free-text URL or phone number is accepted here, and nothing from this planner is saved to a household.</p>
                    </div>
                  ) : null}
                  <div style={{ marginTop: 12 }}>
                    <CheckRow
                      label="I confirm I am an adult and agree this registered public menu may be processed temporarily to prepare a question plan. Nothing is saved after I clear it or close the tab."
                      checked={adult}
                      onChange={setAdult}
                    />
                  </div>
                  <div className="actions-between">
                    <span className="hint">
                      {!selectedBranch ? "Choose a branch first." : !adult ? "Confirm the statement to continue." : "This prepares questions only."}
                    </span>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy || !selectedBranch || !adult}
                      onClick={() => void requestMenu()}
                    >
                      {busy ? "Reading the menu…" : "Make a question plan"}
                    </button>
                  </div>
                  <p className="hint" style={{ marginTop: 12 }}>
                    Guest planning is rate-limited (5 plans per hour globally). For a call with a participating branch, <a className="btn-link" href="/new?fresh=1">make a private check</a>.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="panel">
              <div className="record-item" style={{ marginBottom: 8 }}>
                <div>
                  <p className="eyebrow" style={{ color: "var(--muted)", marginBottom: 2 }}>Menu in memory only · not saved</p>
                  <h3 className="dish-title">{branchInfo?.name}</h3>
                  <p className="hint">{branchInfo?.address}</p>
                </div>
                <button type="button" className="btn-link" onClick={() => { setMenu(null); setBranchInfo(null); setChosen([]); setTargets([]); setShowPlan(false); setGuestError(""); }}>
                  Clear menu
                </button>
              </div>
              <p className="hint" style={{ marginBottom: 10 }}>Source: <code>{branchInfo?.url}</code></p>
              {savedNote ? <p className="notice" role="status">{savedNote}</p> : null}

              {!showPlan || questions.length === 0 ? (
                <>
                  <div className="section-head" style={{ marginTop: 10 }}>
                    <h3 className="pass-section-title" style={{ margin: 0 }}>Choose 1 to 3 dishes</h3>
                    <span className="hint">{chosen.length} of 3 selected</span>
                  </div>
                  <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
                    {menu.map((m, idx) => {
                      const isChosen = chosen.includes(m.id);
                      return (
                        <li key={m.id} className="dish-row">
                          <span className="margin-number">{String(idx + 1).padStart(2, "0")}</span>
                          <div>
                            <CheckRow
                              label={m.label}
                              detail={m.snippet}
                              checked={isChosen}
                              disabled={!isChosen && chosen.length >= 3}
                              onChange={(next) => setChosen((xs) => next ? [...xs, m.id] : xs.filter((x) => x !== m.id))}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <fieldset className="fieldset">
                    <legend className="field-label">Choose 1 to 3 topics</legend>
                    <div className="topic-grid">
                      {TOP_NINE.map((t) => (
                        <CheckRow key={t} label={TARGET_LABELS[t]} checked={targets.includes(t)} disabled={!targets.includes(t) && targets.length >= 3} onChange={(on) => toggleTarget(t, on)} />
                      ))}
                    </div>
                  </fieldset>
                  <fieldset className="fieldset">
                    <legend className="field-label">Additional topic</legend>
                    <CheckRow label={TARGET_LABELS.gluten} detail="Gluten is not the same as wheat and is not substituted automatically." checked={targets.includes("gluten")} disabled={!targets.includes("gluten") && targets.length >= 3} onChange={(on) => toggleTarget("gluten", on)} />
                  </fieldset>
                  <div className="actions-between">
                    <span className="hint">
                      {chosen.length === 0 ? "Choose at least one dish." : targets.length === 0 ? "Choose at least one topic." : "Ready to make the exact question sheet."}
                    </span>
                    <button type="button" className="btn-primary" disabled={questions.length === 0} onClick={() => { setShowPlan(true); setSavedNote("Question sheet ready. Questions only — no restaurant was called."); }}>
                      Make a question plan
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="notice">
                    <strong>Questions only. No restaurant was called.</strong> This plan was built from the registered public menu and stays in this tab only.
                  </div>
                  <div className="section-head" style={{ marginTop: 10 }}>
                    <h2 className="section-title">Your question sheet</h2>
                    <span className="hint">Topics: {targets.map((t) => TARGET_LABELS[t]).join(", ")}</span>
                  </div>
                  <p className="section-lead">
                    <strong>Before any questions, the caller says:</strong> “Hi, this is Ask the Kitchen, an AI assistant calling at the prearranged time about menu ingredients. Press 1 to agree to recording and transcription of your answers; press 9 to decline.”
                  </p>
                  {chosen.map((itemId, di) => {
                    const item = menu.find((m) => m.id === itemId);
                    if (!item) return null;
                    return (
                      <article key={item.id} className="dish-group" style={{ marginTop: 16 }} aria-label={`Dish ${di + 1}: ${item.label}`}>
                        <div className="index-rail" aria-hidden="true"><span className="index-num">{String(di + 1).padStart(2, "0")}</span></div>
                        <div className="dish-stack">
                          <div className="qa-card">
                            <div className="question-band">
                              <div className="dish-name-row">
                                <h3 className="dish-name">{item.label}</h3>
                                <span className="axis-label">Menu excerpt</span>
                              </div>
                              <p className="hint">“{item.snippet}”</p>
                            </div>
                          </div>
                          {questions.filter((q) => q.item === item.id).map((q) => (
                            <div key={q.id} className="qa-card">
                              <div className="question-band">
                                <span className="axis-label axis-label--solo">{q.axis === "ingredients" ? "Ingredients" : "Shared equipment / cross-contact"}</span>
                                <p className="question-text">{q.text}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </article>
                    );
                  })}
                  <div className="actions-between">
                    <button type="button" className="btn-link" onClick={() => { setShowPlan(false); setSavedNote(""); }}>
                      Change selections
                    </button>
                    <button type="button" className="btn-outline" onClick={() => { setMenu(null); setBranchInfo(null); setChosen([]); setTargets([]); setShowPlan(false); setSavedNote(""); setGuestError(""); }}>
                      Clear menu
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
