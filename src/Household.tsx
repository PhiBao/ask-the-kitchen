import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Link } from "react-router";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../convex/_generated/api";
import { TARGET_LABELS, type Target } from "../shared/domain";
import { SignInButton } from "./Auth";
import { CheckRow, Sheet } from "./Sheet";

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
    <form className="sheet" onSubmit={(e) => void submit(e)} aria-label="Create household">
      <h3 className="section-title">Before you start a check</h3>
      <p className="lead">Ask the Kitchen keeps your topics, menu and call notes in a private household. Please confirm all three:</p>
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
      <p className="hint">No names of people with allergies, diagnoses, birth dates or medical history. Read the <Link to="/privacy">privacy notes</Link>.</p>
      <div className="actions">
        <button type="submit" className="btn-primary" disabled={busy || !consent.adult || !consent.collection || !consent.sharing}>
          {busy ? "Creating household…" : "Create household"}
        </button>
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
      <div className="page">
        <p className="eyebrow">Household</p>
        <h1 className="page-title">Your saved profiles and checks</h1>
        <p className="lead">Sign in to create a private household, save topic sets (Set 1–5) and keep previous checks.</p>
        <SignInButton />
      </div>
    );
  }
  if (household === undefined) return <div className="page"><p role="status">Loading household…</p></div>;
  if (household === null) {
    return (
      <div className="page">
        <p className="eyebrow">Household</p>
        <h1 className="page-title">Create your household</h1>
        <ConsentForm />
      </div>
    );
  }
  return (
    <div className="page">
      <p className="eyebrow">Household</p>
      <h1 className="page-title">Saved profiles and checks</h1>
      <p className="lead">You are the {household.role} of this household. <Link to="/new">Start a new check</Link>.</p>
      {note ? <p className="notice">{note}</p> : null}

      <Sheet title="Saved profiles">
        <h2 className="section-title">Saved profiles</h2>
        {household.sets.length === 0 ? (
          <p>No profiles saved. You can still make a one-time check from <Link to="/new">New check</Link>.</p>
        ) : (
          <ul className="plain-list">
            {household.sets.map((s: any) => (
              <li key={s.slot}>
                <strong>Set {s.slot}</strong>: {s.targets.map((t: Target) => TARGET_LABELS[t]).join(", ")}
              </li>
            ))}
          </ul>
        )}
        <p className="hint">Profiles hold only short topic sets. Every new check still needs fresh dish choices, questions and approval; old staff answers are never reused.</p>
      </Sheet>

      <div style={{ height: 24 }} />
      <Sheet title="Previous checks">
        <h2 className="section-title">Previous checks</h2>
        {household.checks.length === 0 ? (
          <p>No checks yet.</p>
        ) : (
          <ul className="plain-list">
            {household.checks.map((c: any) => (
              <li key={c.id}>
                <Link to={`/check/${c.id}`}>Open record</Link> · {c.stage} · {new Date(c.createdAt).toLocaleString()}
              </li>
            ))}
          </ul>
        )}
      </Sheet>

      <div style={{ height: 24 }} />
      <Sheet title="Members">
        <h2 className="section-title">Members</h2>
        <p>{household.memberCount} member{household.memberCount === 1 ? "" : "s"}. Owners invite and remove editors; editors can prepare drafts, while only the owner can approve calls, review audio and manage passes.</p>
        {household.role === "owner" ? (
          <InvitePanel homeId={household.homeId} onNote={setNote} />
        ) : null}
      </Sheet>
    </div>
  );
}

function InvitePanel({ homeId, onNote }: { homeId: any; onNote: (s: string) => void }) {
  const invite = useMutation(api.household.invite);
  const approve = useMutation(api.household.approve);
  const [link, setLink] = useState("");
  const household = useQuery(api.household.mine, {});
  return (
    <div>
      <button
        type="button"
        className="btn-link"
        onClick={async () => {
          try {
            const { token } = await invite({ home: homeId });
            const url = `${window.location.origin}/household#${token}`;
            setLink(url);
            try { await navigator.clipboard.writeText(url); onNote("Invite link copied. It is single-use and expires in 15 minutes."); }
            catch { onNote("Invite link created. Copy it from the field below."); }
          } catch (err) {
            onNote(err instanceof Error ? err.message : "Could not create invite");
          }
        }}
      >
        Create a 15-minute editor invite link
      </button>
      {link ? <p className="hint" style={{ wordBreak: "break-all" }}>{link}</p> : null}
      {household?.pendingRequests?.length ? (
        <ul className="plain-list">
          {household.pendingRequests.map((sub: string) => (
            <li key={sub}>
              Pending request from {sub.slice(0, 12)}…{" "}
              <button type="button" className="btn-link" onClick={() => void approve({ home: homeId, sub }).then(() => onNote("Editor approved."))}>
                Approve as editor
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
