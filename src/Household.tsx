import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Link } from "react-router";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../convex/_generated/api";
import { TARGET_LABELS, type Target } from "../shared/domain";
import { SignInButton } from "./Auth";
import { CheckRow, LoadingPage, phaseLabel } from "./Sheet";

export function ConsentForm() {
  const createHome = useMutation(api.household.create);
  const [consent, setConsent] = useState({ adult: false, collection: false, sharing: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createHome({
        adultConfirm: consent.adult,
        collectionOptIn: consent.collection,
        sharingConsent: consent.sharing,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create household");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel" onSubmit={(e) => void submit(e)} aria-label="Create household">
      <h2 className="section-title" style={{ color: "var(--ink)", fontSize: 23, lineHeight: "29px" }}>Before you start a check</h2>
      <p className="lead" style={{ marginTop: 6 }}>Ask the Kitchen keeps your topics, menu and call notes in a private household. Please confirm all three:</p>
      <div style={{ marginTop: 12 }}>
        <CheckRow
          label="I confirm I am an adult (18 or older)."
          checked={consent.adult}
          onChange={(v) => setConsent({ ...consent, adult: v })}
        />
        <CheckRow
          label="I agree my selected ingredient topics and menu choices may be processed to prepare restaurant questions and align staff quotes."
          checked={consent.collection}
          onChange={(v) => setConsent({ ...consent, collection: v })}
        />
        <CheckRow
          label="I separately agree that the selected topics and questions may be shared with a participating restaurant during a call I approve."
          checked={consent.sharing}
          onChange={(v) => setConsent({ ...consent, sharing: v })}
        />
      </div>
      <p className="hint" style={{ marginTop: 10 }}>No names of people with allergies, diagnoses, birth dates or medical history. Read the <Link to="/privacy">privacy notes</Link>.</p>
      <div className="actions">
        <button type="submit" className="btn-primary" disabled={busy || !consent.adult || !consent.collection || !consent.sharing}>
          {busy ? "Creating household…" : "Create household"}
        </button>
        {busy || !consent.adult || !consent.collection || !consent.sharing ? (
          <span className="hint">Tick all three statements to continue.</span>
        ) : null}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
    </form>
  );
}

export function HouseholdPage() {
  const { user } = useAuth();
  const household = useQuery(api.household.mine, user ? {} : "skip");
  const [note, setNote] = useState("");

  if (!user) {
    return (
      <main className="sheet page-frame">
        <header className="page-head">
          <p className="eyebrow">Household</p>
          <h1 className="page-title">Your saved profiles and checks</h1>
          <p className="lead">Sign in to create a private household, save topic sets (Set 1–5) and keep previous checks.</p>
        </header>
        <SignInButton />
      </main>
    );
  }
  if (household === undefined) {
    return <LoadingPage eyebrow="Household" title="Opening household…">Loading your saved profiles, checks and members.</LoadingPage>;
  }
  if (household === null) {
    return (
      <main className="sheet page-frame">
        <header className="page-head">
          <p className="eyebrow">Household</p>
          <h1 className="page-title">Create your household</h1>
          <p className="lead">A private space for topic sets and previous checks. Old staff answers are never reused for a new call.</p>
        </header>
        <div style={{ maxWidth: 720 }}><ConsentForm /></div>
      </main>
    );
  }
  return (
    <main className="sheet page-frame">
      <header className="page-head">
        <p className="eyebrow">Household</p>
        <h1 className="page-title">Saved profiles and checks</h1>
        <p className="lead">You are the {household.role} of this household. <Link className="btn-link" to="/new">Start a new check</Link>.</p>
        {note ? <p className="notice" role="status">{note}</p> : null}
      </header>

      <div className="house-grid">
        <div className="house-stack">
          <section className="panel" aria-labelledby="saved-profiles">
            <h2 id="saved-profiles" className="section-title" style={{ color: "var(--ink)", marginBottom: 8 }}>Saved profiles</h2>
            {household.sets.length === 0 ? (
              <p className="hint">No profiles saved. You can still make a one-time check from <Link className="btn-link" to="/new">New check</Link>.</p>
            ) : (
              <ul className="plain-list">
                {household.sets.map((s: any) => (
                  <li key={s.slot}>
                    <strong>Set {s.slot}</strong>: {s.targets.map((t: Target) => TARGET_LABELS[t]).join(", ")}
                  </li>
                ))}
              </ul>
            )}
            <p className="hint" style={{ marginTop: 12 }}>
              Profiles hold only short topic sets. Every new check still needs fresh dish choices, questions and approval; old staff answers are never reused.
            </p>
          </section>
          <MembersPanel household={household} onNote={setNote} />
        </div>

        <section className="panel" aria-labelledby="previous-checks">
          <h2 id="previous-checks" className="section-title" style={{ color: "var(--ink)", marginBottom: 8 }}>Previous checks</h2>
          {household.checks.length === 0 ? (
            <p className="hint">No checks yet. <Link className="btn-link" to="/new">Make one question sheet</Link>.</p>
          ) : (
            <ul className="plain-list">
              {household.checks.map((c: any) => (
                <li key={c.id}>
                  <div className="record-item">
                    <span>{phaseLabel(c.stage)}</span>
                    <span className="record-date">{new Date(c.createdAt).toLocaleString()}</span>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <Link className="btn-link" to={`/check/${c.id}`}>Open record</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

function MembersPanel({ household, onNote }: { household: any; onNote: (s: string) => void }) {
  return (
    <section className="panel" aria-labelledby="members">
      <h2 id="members" className="section-title" style={{ color: "var(--ink)", marginBottom: 8 }}>Members</h2>
      <p className="hint">
        {household.memberCount} member{household.memberCount === 1 ? "" : "s"}. Owners invite and remove editors; editors can prepare drafts, while only the owner can approve calls, review audio and manage passes.
      </p>
      {household.role === "owner" ? (
        <InvitePanel homeId={household.homeId} onNote={onNote} />
      ) : (
        <p className="hint" style={{ marginTop: 10 }}>Only the owner can invite or approve editors.</p>
      )}
    </section>
  );
}

function InvitePanel({ homeId, onNote }: { homeId: any; onNote: (s: string) => void }) {
  const invite = useMutation(api.household.invite);
  const approve = useMutation(api.household.approve);
  const [link, setLink] = useState("");
  const household = useQuery(api.household.mine, {});
  return (
    <div style={{ marginTop: 14, borderTop: "1px solid var(--rule-transcript)", paddingTop: 14 }}>
      <button
        type="button"
        className="btn-outline"
        onClick={async () => {
          try {
            const { token } = await invite({ home: homeId });
            const url = `${window.location.origin}/household#${token}`;
            setLink(url);
            try {
              await navigator.clipboard.writeText(url);
              onNote("Invite link copied. It is single-use and expires in 15 minutes.");
            } catch {
              onNote("Invite link created. Copy it from the field below.");
            }
          } catch (err) {
            onNote(err instanceof Error ? err.message : "Could not create invite");
          }
        }}
      >
        Create a 15-minute editor invite link
      </button>
      {link ? <p className="invite-box" style={{ wordBreak: "break-all" }}>{link}</p> : null}
      {household?.pendingRequests?.length ? (
        <ul className="plain-list">
          {household.pendingRequests.map((sub: string) => (
            <li key={sub}>
              <div className="record-item">
                <span>Pending request from {sub.slice(0, 12)}…</span>
                <button type="button" className="btn-link" onClick={() => void approve({ home: homeId, sub }).then(() => onNote("Editor approved."))}>
                  Approve as editor
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
