import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../convex/_generated/api";
import { TARGET_LABELS, type Target } from "../shared/domain";
import { SignInButton } from "./Auth";
import { CheckRow, LoadingPage, phaseLabel } from "./Sheet";

const INVITE_STORAGE = "atk_invite";

function readInviteToken(): string | null {
  const hash = window.location.hash && window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  if (hash && /^[A-Za-z0-9_-]{16,128}$/.test(hash)) {
    try { window.sessionStorage.setItem(INVITE_STORAGE, hash); } catch { /* storage unavailable */ }
    return hash;
  }
  try {
    const saved = window.sessionStorage.getItem(INVITE_STORAGE);
    return saved && /^[A-Za-z0-9_-]{16,128}$/.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

function clearInviteStorage() {
  try { window.sessionStorage.removeItem(INVITE_STORAGE); } catch { /* ignore */ }
}

function inviteErrorText(err: unknown): string {
  const code = (err instanceof Error ? err.message : "").replace(/^.*?:\s*/, "").trim();
  if (code === "invalid") return "This invite link is invalid, already used or expired. Ask the owner for a new one.";
  if (code === "unauthenticated") return "Sign in to accept the invite.";
  return "Could not accept the invite. Try again in a moment.";
}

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
  const { user, isLoading: authLoading } = useAuth();
  const navigate = useNavigate();
  const household = useQuery(api.household.mine, user ? {} : "skip");
  const join = useMutation(api.household.join);
  const remove = useMutation(api.household.remove);
  const leave = useMutation(api.household.leave);
  const deleteSet = useMutation(api.household.deleteSet);
  const deleteHome = useMutation(api.household.deleteHome);

  const [note, setNote] = useState("");
  const [inviteToken, setInviteToken] = useState<string | null>(() => readInviteToken());
  const [inviteState, setInviteState] = useState<"idle" | "joining" | "pending" | "invalid" | "joined">("idle");
  const [inviteError, setInviteError] = useState("");
  const joinStarted = useRef(false);

  useLayoutEffect(() => {
    if (window.location.hash) window.history.replaceState(null, "", "/household");
  }, []);

  useEffect(() => {
    if (!inviteToken || !user || inviteState !== "idle" || joinStarted.current) return;
    joinStarted.current = true;
    setInviteState("joining");
    void join({ token: inviteToken })
      .then((res) => {
        clearInviteStorage();
        setInviteToken(null);
        setInviteState(res.pending ? "pending" : "joined");
      })
      .catch((err) => {
        clearInviteStorage();
        setInviteToken(null);
        setInviteError(inviteErrorText(err));
        setInviteState("invalid");
      });
  }, [inviteToken, user, inviteState, join]);

  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmDeleteSlot, setConfirmDeleteSlot] = useState<number | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDeleteHome, setConfirmDeleteHome] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  async function doRemove(sub: string) {
    if (!household) return;
    setBusyAction(true);
    setNote("");
    try {
      await remove({ home: household.homeId, sub });
      setConfirmRemove(null);
      setNote("Member removed. Their access is gone; active approvals and passes were revoked.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not remove member.");
    } finally {
      setBusyAction(false);
    }
  }

  async function doDeleteSet(slot: number) {
    if (!household) return;
    setBusyAction(true);
    setNote("");
    try {
      await deleteSet({ home: household.homeId, slot });
      setConfirmDeleteSlot(null);
      setNote(`Set ${slot} deleted. Previous checks are unchanged.`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not delete profile.");
    } finally {
      setBusyAction(false);
    }
  }

  async function doLeave() {
    if (!household) return;
    setBusyAction(true);
    try {
      await leave({ home: household.homeId });
      setConfirmLeave(false);
      setNote("You left the household. Your access was removed.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not leave household.");
    } finally {
      setBusyAction(false);
    }
  }

  async function doDeleteHome() {
    if (!household) return;
    setBusyAction(true);
    try {
      await deleteHome({ home: household.homeId });
      navigate("/");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not delete household.");
      setBusyAction(false);
    }
  }

  if (!user) {
    if (inviteToken) {
      return (
        <main className="sheet page-frame">
          <header className="page-head">
            <p className="eyebrow">Household invite</p>
            <h1 className="page-title">Join a household as an editor</h1>
            <p className="lead">Sign in to request access. The owner confirms you before you can see or edit anything in the household.</p>
          </header>
          <div className="panel" style={{ maxWidth: 560 }}>
            <p className="hint" style={{ marginBottom: 14 }}>The invite link is single-use and expires 15 minutes after it was created.</p>
            <SignInButton label="Sign in to continue" />
            {authLoading ? <p className="hint" style={{ marginTop: 10 }}>Checking your session…</p> : null}
          </div>
        </main>
      );
    }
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

  if (inviteState === "joining" || (inviteState === "pending" && household === null)) {
    return (
      <main className="sheet page-frame">
        <header className="page-head">
          <p className="eyebrow">Household invite</p>
          <h1 className="page-title">{inviteState === "pending" ? "Request sent to the owner" : "Checking your invite…"}</h1>
          <p className="lead">
            {inviteState === "pending"
              ? "The owner needs to approve you as an editor. This page updates as soon as they do."
              : "One moment while we validate the single-use invite."}
          </p>
        </header>
        <div className="panel" style={{ maxWidth: 620 }}>
          {inviteState === "pending" ? (
            <>
              <p className="hint">Until approved, you cannot see the household, its checks or its profiles. The invite link has already been used and cannot be forwarded again.</p>
              <div className="actions"><Link className="btn-outline" to="/">Back to the start</Link></div>
            </>
          ) : (
            <div className="skeleton-line mid" aria-hidden="true" />
          )}
        </div>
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
        {inviteState === "invalid" ? <p className="error" role="alert">{inviteError}</p> : null}
        <div style={{ maxWidth: 720 }}><ConsentForm /></div>
      </main>
    );
  }

  const isOwner = household.role === "owner";
  return (
    <main className="sheet page-frame">
      <header className="page-head">
        <p className="eyebrow">Household</p>
        <h1 className="page-title">Saved profiles and checks</h1>
        <p className="lead">You are the {household.role} of this household. <Link className="btn-link" to="/new?fresh=1">Start a new check</Link>.</p>
        {inviteState === "invalid" ? <p className="error" role="alert">{inviteError}</p> : null}
        {inviteState === "joined" ? <p className="notice">You are already part of this household.</p> : null}
        {note ? <p className="notice" role="status">{note}</p> : null}
      </header>

      <div className="house-grid">
        <div className="house-stack">
          <section className="panel" aria-labelledby="saved-profiles">
            <h2 id="saved-profiles" className="section-title" style={{ color: "var(--ink)", marginBottom: 8 }}>Saved profiles</h2>
            {household.sets.length === 0 ? (
              <p className="hint">No profiles saved. You can still make a one-time check from <Link className="btn-link" to="/new?fresh=1">New check</Link>.</p>
            ) : (
              <ul className="plain-list">
                {household.sets.map((s: any) => (
                  <li key={s.slot}>
                    <div className="record-item">
                      <span><strong>Set {s.slot}</strong>: {s.targets.map((t: Target) => TARGET_LABELS[t]).join(", ")}</span>
                      <span className="record-date">Revision {s.revision}</span>
                    </div>
                    <div className="invite-row">
                      <Link className="btn-link" to="/new?fresh=1" state={{ targets: s.targets }}>Use for a new check</Link>
                      <button type="button" className="btn-link" onClick={() => setConfirmDeleteSlot(s.slot)}>Delete</button>
                    </div>
                    {confirmDeleteSlot === s.slot ? (
                      <div className="notice notice--warn" role="alertdialog" aria-label={`Delete Set ${s.slot}`}>
                        <p><strong>Delete Set {s.slot}?</strong> This removes the saved topic profile only. Previous checks and their reviewed words stay until their retention window ends.</p>
                        <div className="actions">
                          <button type="button" className="btn-destructive" disabled={busyAction} onClick={() => void doDeleteSet(s.slot)}>Delete profile</button>
                          <button type="button" className="btn-link" disabled={busyAction} onClick={() => setConfirmDeleteSlot(null)}>Cancel</button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="hint" style={{ marginTop: 12 }}>
              Profiles hold only short topic sets. Every new check still needs fresh dish choices, questions and approval; old staff answers are never reused.
            </p>
          </section>
          <MembersPanel
            household={household}
            user={user}
            isOwner={isOwner}
            confirmRemove={confirmRemove}
            setConfirmRemove={setConfirmRemove}
            busyAction={busyAction}
            onRemove={doRemove}
            onNote={setNote}
            confirmLeave={confirmLeave}
            setConfirmLeave={setConfirmLeave}
            onLeave={doLeave}
            confirmDeleteHome={confirmDeleteHome}
            setConfirmDeleteHome={setConfirmDeleteHome}
            onDeleteHome={doDeleteHome}
          />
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
          <p className="hint" style={{ marginTop: 14 }}>Past checks are dated records. A new check always needs fresh dishes, topics and plan approval.</p>
        </section>
      </div>
    </main>
  );
}

function MembersPanel({
  household,
  user,
  isOwner,
  confirmRemove,
  setConfirmRemove,
  busyAction,
  onRemove,
  onNote,
  confirmLeave,
  setConfirmLeave,
  onLeave,
  confirmDeleteHome,
  setConfirmDeleteHome,
  onDeleteHome,
}: {
  household: any;
  user: any;
  isOwner: boolean;
  confirmRemove: string | null;
  setConfirmRemove: (s: string | null) => void;
  busyAction: boolean;
  onRemove: (sub: string) => Promise<void> | void;
  onNote: (s: string) => void;
  confirmLeave: boolean;
  setConfirmLeave: (b: boolean) => void;
  onLeave: () => Promise<void> | void;
  confirmDeleteHome: boolean;
  setConfirmDeleteHome: (b: boolean) => void;
  onDeleteHome: () => Promise<void> | void;
}) {
  return (
    <section className="panel" aria-labelledby="members">
      <h2 id="members" className="section-title" style={{ color: "var(--ink)", marginBottom: 8 }}>Members</h2>
      <p className="hint">
        {household.memberCount} member{household.memberCount === 1 ? "" : "s"}. Owners invite and remove editors; editors can prepare drafts, while only the owner can approve calls, review audio and manage passes.
      </p>
      <ul className="plain-list">
        {(household.members ?? []).map((m: any) => (
          <li key={m.sub}>
            <div className="record-item">
              <span>
                {m.isYou ? "You" : `Member ${String(m.sub).slice(0, 12)}…`} · <span className="record-date">{m.role}</span>
              </span>
              {isOwner && !m.isYou && m.role !== "owner" ? (
                <button type="button" className="btn-link" onClick={() => setConfirmRemove(m.sub)}>Remove</button>
              ) : null}
            </div>
            {confirmRemove === m.sub ? (
              <div className="notice notice--warn" role="alertdialog" aria-label="Confirm removal">
                <p><strong>Remove this editor?</strong> They lose access immediately. Active checks are cancelled and every pass link for this household is revoked.</p>
                <div className="actions">
                  <button type="button" className="btn-destructive" disabled={busyAction} onClick={() => void onRemove(m.sub)}>Remove editor</button>
                  <button type="button" className="btn-link" disabled={busyAction} onClick={() => setConfirmRemove(null)}>Cancel</button>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      {isOwner ? (
        <>
          <InvitePanel homeId={household.homeId} onNote={onNote} />
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--rule-transcript)" }}>
            {confirmDeleteHome ? (
              <div className="notice notice--warn" role="alertdialog" aria-label="Delete household">
                <p><strong>Delete this household?</strong> All checks, profiles, passes and memberships are removed. This cannot be undone.</p>
                <div className="actions">
                  <button type="button" className="btn-destructive" disabled={busyAction} onClick={() => void onDeleteHome()}>Delete household</button>
                  <button type="button" className="btn-link" disabled={busyAction} onClick={() => setConfirmDeleteHome(false)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn-revoke" onClick={() => setConfirmDeleteHome(true)}>Delete household…</button>
            )}
          </div>
        </>
      ) : (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--rule-transcript)" }}>
          {confirmLeave ? (
            <div className="notice notice--warn" role="alertdialog" aria-label="Leave household">
              <p><strong>Leave this household?</strong> Your access ends now. You will need a new invite to return.</p>
              <div className="actions">
                <button type="button" className="btn-destructive" disabled={busyAction} onClick={() => void onLeave()}>Leave household</button>
                <button type="button" className="btn-link" disabled={busyAction} onClick={() => setConfirmLeave(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn-revoke" onClick={() => setConfirmLeave(true)}>Leave household…</button>
          )}
        </div>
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
      {link ? (
        <>
          <p className="invite-box" style={{ wordBreak: "break-all" }}>{link}</p>
          <div className="invite-row">
            <button
              type="button"
              className="btn-link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  onNote("Invite link copied.");
                } catch {
                  onNote("Copy didn’t work here. Select the link above and copy it manually.");
                }
              }}
            >
              Copy invite link
            </button>
            <span className="hint">Single use · 15 minutes · the fragment never goes to the server</span>
          </div>
        </>
      ) : null}
      {household?.pendingRequests?.length ? (
        <ul className="plain-list">
          {household.pendingRequests.map((sub: string) => (
            <li key={sub}>
              <div className="record-item">
                <span>Pending request from {sub.slice(0, 12)}…</span>
                <button type="button" className="btn-link" onClick={() => void approve({ home: homeId, sub }).then(() => onNote("Editor approved.")).catch(() => onNote("Could not approve request."))}>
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
