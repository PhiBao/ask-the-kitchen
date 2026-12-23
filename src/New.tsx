import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { Link, useLocation, useNavigate } from "react-router";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { TARGETS, TARGET_LABELS, type Target } from "../shared/domain";
import { CheckRow } from "./Sheet";
import { ConsentForm } from "./Household";

const ERROR_TEXT: Record<string, string> = {
  forbidden: "You need to be signed in and belong to this household.",
  stale: "This check changed in another tab. Reload and try again.",
  limit: "The pilot's call or menu limit has been reached. Try again later.",
  invalid: "That step isn't valid for this check right now.",
  branchMismatch: "We could not match this restaurant to the branch record, so no questions were generated. Try another branch or retake the menu.",
  lookupUnavailable: "The restaurant lookup is unavailable right now. Try again in a moment.",
  scrapeUnavailable: "We could not fetch that menu URL. Try a photo of the menu instead.",
  menuUnreadable: "That menu could not be read. Retake a clearer, complete photo.",
  modelUnavailable: "The menu reader is unavailable right now. Try again in a moment.",
  invalidImage: "That image isn't a supported JPEG or PNG under 3 MB after resizing.",
  unavailable: "Service temporarily unavailable. Try again.",
  notFound: "Not found.",
};

function message(code: string | undefined): string {
  return (code && ERROR_TEXT[code]) || "Something went wrong. Try again.";
}

async function normalizePhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) throw new Error("invalidImage");
  const bitmap = await createImageBitmap(file);
  const maxSide = 2048;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("invalidImage");
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  if (!blob || blob.size > 3 * 1024 * 1024) throw new Error("invalidImage");
  return blob;
}

const TOP_NINE = TARGETS.filter((t) => t !== "gluten");

export function NewCheck() {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isFresh = new URLSearchParams(location.search).has("fresh");
  const preloadTargets = (location.state as { targets?: unknown } | null)?.targets;
  const branches = useQuery(api.checks.branches);
  const household = useQuery(api.household.mine, user ? {} : "skip");
  const createCheck = useMutation(api.checks.create);
  const attachPhoto = useMutation(api.checks.attachPhoto);
  const setUrlSource = useMutation(api.checks.setUrlSource);
  const select = useMutation(api.checks.select);
  const uploadUrl = useMutation(api.checks.generatePhotoUploadUrl);
  const analyze = useAction(api.menus.analyze);
  const saveSet = useMutation(api.household.saveSet);

  const requestId = useRef<string>(crypto.randomUUID());
  const [step, setStep] = useState(1);
  const [branchSlug, setBranchSlug] = useState("");
  const [checkId, setCheckId] = useState<Id<"checks"> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const check = useQuery(api.checks.get, checkId ? { id: checkId } : "skip");
  const [sourceKind, setSourceKind] = useState<"photo" | "url">("photo");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [readState, setReadState] = useState<"idle" | "reading" | "done">("idle");
  const [chosen, setChosen] = useState<number[]>([]);
  const [confirmed, setConfirmed] = useState<number[]>([]);
  const [targets, setTargets] = useState<Target[]>(() =>
    Array.isArray(preloadTargets)
      ? [...new Set(preloadTargets.filter((t): t is Target => TARGETS.includes(t as Target)))].slice(0, 3)
      : [],
  );
  const [saveAs, setSaveAs] = useState<number | "">("");
  const [savedNote, setSavedNote] = useState("");
  const restoredRef = useRef(false);
  const [hydrated, setHydrated] = useState(false);

  const draftKey = user ? `atk_wizard_v1:${user.id}` : null;

  // Restore a private draft within this browser tab after a reload. Never uses a URL or localStorage.
  useEffect(() => {
    if (!user || !draftKey || restoredRef.current) return;
    restoredRef.current = true;
    if (isFresh) {
      try { window.sessionStorage.removeItem(draftKey); } catch { /* storage unavailable */ }
      try { window.history.replaceState(null, "", "/new"); } catch { /* ignore */ }
      setHydrated(true);
      return;
    }
    try {
      const raw = window.sessionStorage.getItem(draftKey);
      if (raw) {
        const saved = JSON.parse(raw) as any;
        if (saved && typeof saved === "object") {
          if (Number.isInteger(saved.step) && saved.step >= 1 && saved.step <= 4) setStep(saved.step);
          if (typeof saved.checkId === "string" && saved.checkId) setCheckId(saved.checkId as Id<"checks">);
          if (typeof saved.branchSlug === "string") setBranchSlug(saved.branchSlug);
          if (Array.isArray(saved.chosen)) setChosen(saved.chosen.filter((x: any) => typeof x === "number"));
          if (Array.isArray(saved.confirmed)) setConfirmed(saved.confirmed.filter((x: any) => typeof x === "number"));
          if (Array.isArray(saved.targets)) {
            setTargets(saved.targets.filter((t: any) => TARGETS.includes(t as Target)).slice(0, 3) as Target[]);
          }
          if (saved.sourceKind === "url" || saved.sourceKind === "photo") setSourceKind(saved.sourceKind);
        }
      }
    } catch { /* invalid stored state: start clean */ }
    setHydrated(true);
  }, [user, draftKey, isFresh]);

  useEffect(() => {
    if (!user || !draftKey || !hydrated) return;
    try {
      window.sessionStorage.setItem(
        draftKey,
        JSON.stringify({ step, checkId, branchSlug, sourceKind, chosen, confirmed, targets }),
      );
    } catch { /* storage unavailable: component state still works */ }
  }, [user, draftKey, hydrated, step, checkId, branchSlug, sourceKind, chosen, confirmed, targets]);

  useEffect(() => {
    if (check === null && checkId) {
      setCheckId(null);
      setStep(1);
      setError("That draft is no longer available. Start a new check.");
      if (draftKey) {
        try { window.sessionStorage.removeItem(draftKey); } catch { /* ignore */ }
      }
    }
  }, [check, checkId, draftKey]);

  const branch = useMemo(() => branches?.find((b) => b.slug === branchSlug), [branches, branchSlug]);

  async function begin(nextSlug: string) {
    setBusy(true);
    setError("");
    try {
      if (checkId) {
        setBranchSlug(nextSlug);
        setStep(2);
        return;
      }
      const id = await createCheck({ branchSlug: nextSlug, requestId: requestId.current });
      setCheckId(id);
      setBranchSlug(nextSlug);
      setStep(2);
    } catch (err) {
      setError(message(err instanceof Error ? err.message.replace(/^.*?:\s*/, "") : undefined));
    } finally {
      setBusy(false);
    }
  }

  async function runAnalyze(currentRevision: number) {
    setReadState("reading");
    setError("");
    try {
      const res = await analyze({ id: checkId!, revision: currentRevision });
      if (!res.ok) {
        setReadState("idle");
        setError(message(res.code));
        return;
      }
      setReadState("done");
    } catch {
      setReadState("idle");
      setError(message("unavailable"));
    }
  }

  async function onPhoto(file: File | null) {
    if (!file || !check || !checkId) return;
    setError("");
    setReadState("reading");
    try {
      const blob = await normalizePhoto(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));
      const url = await uploadUrl({});
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      if (!res.ok) throw new Error("unavailable");
      const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
      const attached = await attachPhoto({ id: checkId, revision: check.revision, photoId: storageId });
      setChosen([]);
      setConfirmed([]);
      await runAnalyze(attached.revision);
    } catch (err) {
      setReadState("idle");
      const code = err instanceof Error ? err.message : "invalidImage";
      setError(message(code === "invalidImage" ? "invalidImage" : "unavailable"));
    }
  }

  async function onUrlSource() {
    if (!check || !checkId) return;
    setError("");
    setBusy(true);
    try {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      const res = await setUrlSource({ id: checkId, revision: check.revision });
      setChosen([]);
      setConfirmed([]);
      setReadState("reading");
      await runAnalyze(res.revision);
    } catch (err) {
      setReadState("idle");
      setError(message(err instanceof Error ? err.message.replace(/^.*?:\s*/, "") : undefined));
    } finally {
      setBusy(false);
    }
  }

  const menu = check?.menu ?? [];
  const canStep3 = menu.length > 0 && readState !== "reading";
  const chosenReady =
    chosen.length >= 1 && chosen.length <= 3 && chosen.every((id) => confirmed.includes(id));
  const canStep4 = chosenReady;

  async function submitPlan() {
    if (!check || !checkId) return;
    setBusy(true);
    setError("");
    try {
      const res = await select({ id: checkId, revision: check.revision, chosen, targets });
      if (saveAs !== "" && household) {
        await saveSet({ home: household.homeId, slot: Number(saveAs), targets, sharingConsent: true });
        setSavedNote(`Saved as Set ${saveAs}.`);
      }
      void res;
      if (draftKey) {
        try { window.sessionStorage.removeItem(draftKey); } catch { /* ignore */ }
      }
      navigate(`/check/${checkId}`);
    } catch (err) {
      setError(message(err instanceof Error ? err.message.replace(/^.*?:\s*/, "") : undefined));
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

  const disabledReason =
    step === 3 && chosen.length === 0
      ? "Choose 1 to 3 dishes to continue."
      : step === 3 && chosen.length > 3
        ? "Choose at most 3 dishes."
        : step === 3 && !chosenReady
          ? "Tick “Name matches the menu” for each chosen dish."
          : step === 4 && targets.length === 0
            ? "Choose 1 to 3 topics to continue."
            : "";
  const chosenLabels = menu.filter((m: any) => chosen.includes(m.id)).map((m: any) => m.label);
  const topicLabels = targets.map((t) => TARGET_LABELS[t]);

  return (
    <main className="sheet page-frame">
      <header className="wizard-head">
        <p className="eyebrow">New check</p>
        <h1 className="page-title">Make one question sheet</h1>
        <p className="lead">Choose a branch, bring its menu, confirm the dishes and pick the topics. Nothing is called until you approve the exact questions.</p>
        {!user ? (
          <p className="notice">
            You are not signed in. <button type="button" className="btn-link" onClick={() => void signIn()}>Sign in</button> to choose a participating restaurant and keep private drafts.
          </p>
        ) : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {!(user && household === null) ? (
          <>
            <div className="steps" aria-hidden="true">
              {[1, 2, 3, 4].map((n) => <span key={n} className={`step-seg${n <= step ? " is-done" : ""}`} />)}
            </div>
            <p className="step" style={{ marginTop: 8 }}>Step {step} of 4</p>
          </>
        ) : null}
      </header>

      {user && household === null ? (
        <ConsentForm />
      ) : (
        <div className="wizard-grid">
          <div>
            {step === 1 ? (
              <section className="panel wizard-panel">
                <h2 className="section-title">Find a participating restaurant</h2>
                <p className="lead" style={{ marginBottom: 14 }}>
                  Pick the exact branch. Only branches listed here can be prepared; calling requires a separate founder-granted time slot and is never automatic.
                </p>
                {branches === undefined ? <p className="hint" role="status">Loading participating locations…</p> : null}
                {branches && branches.length === 0 ? (
                  <p className="hint">No participating location found yet. <Link className="btn-link" to="/proof">Try a menu without calling</Link>.</p>
                ) : null}
                <ul className="plain-list" style={{ gap: 10 }}>
                  {branches?.map((b: any) => (
                    <li key={b.slug} style={{ padding: 0, borderBottom: "none" }}>
                      <button
                        type="button"
                        className={`option-row${branchSlug === b.slug ? " is-selected" : ""}`}
                        aria-pressed={branchSlug === b.slug}
                        onClick={() => setBranchSlug(b.slug)}
                      >
                        <strong>{b.name}</strong>
                        <span>{b.address}</span>
                        <span className="hint">
                          {b.isRehearsal
                            ? "Technical rehearsal · simulated staff — not a restaurant"
                            : b.callable
                              ? "Calling slot open now (authorization required)"
                              : "Menu planning only · calling not authorized for this branch"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="actions-between">
                  <span className="hint">{branchSlug ? "Branch selected." : "Select a branch to continue."}</span>
                  <button type="button" className="btn-primary" disabled={!branchSlug || busy || !user} onClick={() => void begin(branchSlug)}>
                    {busy ? "Opening check…" : "Continue"}
                  </button>
                </div>
              </section>
            ) : null}

            {step === 2 ? (
              <section className="panel wizard-panel">
                <h2 className="section-title">Bring the menu for {branch?.name}</h2>
                <p className="lead" style={{ marginBottom: 12 }}>{branch?.address}</p>
                <div className="field">
                  <span className="field-label">Menu source</span>
                  <div className="radio-row">
                    <label><input type="radio" name="source" checked={sourceKind === "photo"} onChange={() => setSourceKind("photo")} /> Menu photo</label>
                    <label><input type="radio" name="source" checked={sourceKind === "url"} onChange={() => setSourceKind("url")} disabled={!branch?.hasMenuUrl} /> Menu URL {branch?.hasMenuUrl ? "" : "(none registered)"}</label>
                  </div>
                </div>
                {sourceKind === "photo" ? (
                  <div className="field">
                    <label className="field-label" htmlFor="menu-photo">Choose a menu photo (JPEG, PNG or WebP up to 3 MB after resizing)</label>
                    <input id="menu-photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => void onPhoto(e.target.files?.[0] ?? null)} />
                    {previewUrl ? (
                      <figure className="preview">
                        <img src={previewUrl} alt="Selected menu preview" />
                        <figcaption className="hint">Preview resized to at most 2048px.</figcaption>
                      </figure>
                    ) : null}
                  </div>
                ) : (
                  <div className="field">
                    <p className="hint">Registered menu URL</p>
                    <p><code>{branch?.menuUrl ?? "none"}</code></p>
                    <button type="button" className="btn-outline" disabled={busy || readState === "reading"} onClick={() => void onUrlSource()}>
                      {readState === "reading" ? "Fetching and reading…" : "Fetch and read the menu"}
                    </button>
                  </div>
                )}
                {readState === "reading" ? <p className="hint" role="status" style={{ marginTop: 10 }}>Reading the menu…</p> : null}
                {menu.length > 0 ? (
                  <div className="menu-read-state">
                    <p>Read {menu.length} dishes.</p>
                    <button type="button" className="btn-outline" onClick={() => setStep(3)}>Continue to dishes</button>
                  </div>
                ) : null}
                <div className="actions-between">
                  <button type="button" className="btn-link" onClick={() => setStep(1)}>Back</button>
                  <button type="button" className="btn-primary" disabled={!canStep3} onClick={() => setStep(3)}>Continue</button>
                </div>
                {!canStep3 ? <p className="hint" style={{ marginTop: 8 }}>Continue becomes available after a menu is read.</p> : null}
              </section>
            ) : null}

            {step === 3 && check ? (
              <section className="panel wizard-panel">
                <h2 className="section-title">Which dishes should we ask about?</h2>
                <p className="hint">{chosen.length} of 3 selected. Choose 1 to 3 dishes, and tick “Name matches the menu” for each.</p>
                <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0 }}>
                  {menu.map((m: any, idx: number) => {
                    const isChosen = chosen.includes(m.id);
                    const isConfirmed = confirmed.includes(m.id);
                    return (
                      <li key={m.id} className="dish-row">
                        <span className="margin-number">{String(idx + 1).padStart(2, "0")}</span>
                        <div>
                          <CheckRow
                            label={m.label}
                            detail={m.snippet}
                            checked={isChosen}
                            disabled={!isChosen && chosen.length >= 3}
                            onChange={(next) => {
                              setChosen((xs) => (next ? [...xs, m.id] : xs.filter((x) => x !== m.id)));
                              if (!next) setConfirmed((xs) => xs.filter((x) => x !== m.id));
                            }}
                          />
                          {isChosen ? (
                            <CheckRow
                              label="Name matches the menu"
                              checked={isConfirmed}
                              onChange={(next) => setConfirmed((xs) => (next ? [...xs, m.id] : xs.filter((x) => x !== m.id)))}
                            />
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <div className="actions-between">
                  <button type="button" className="btn-link" onClick={() => setStep(2)}>Back</button>
                  <button type="button" className="btn-primary" disabled={!canStep4} onClick={() => setStep(4)}>Continue</button>
                </div>
                {disabledReason ? <p className="hint" style={{ marginTop: 8 }}>{disabledReason}</p> : null}
              </section>
            ) : null}

            {step === 4 && check ? (
              <section className="panel wizard-panel">
                <h2 className="section-title">What should we ask about?</h2>
                {household && household.sets.length > 0 ? (
                  <div className="field">
                    <p className="field-label">Saved profiles</p>
                    <ul className="plain-list">
                      {household.sets.map((s: any) => (
                        <li key={s.slot}>
                          <button type="button" className="btn-link" onClick={() => setTargets(s.targets as Target[])}>
                            Use Set {s.slot}: {s.targets.map((t: string) => TARGET_LABELS[t as Target]).join(", ")}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <fieldset className="fieldset">
                  <legend className="field-label">Topics (choose 1 to 3)</legend>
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
                <p className="hint">The caller says only the selected topics and dish questions aloud — never a profile label, identity or medical history.</p>
                {household ? (
                  <div className="field">
                    <label className="field-label" htmlFor="save-as">Optional: save these topics as a household profile</label>
                    <select id="save-as" value={saveAs} onChange={(e) => setSaveAs(e.target.value === "" ? "" : Number(e.target.value))}>
                      <option value="">Do not save</option>
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Set {n}</option>)}
                    </select>
                    {savedNote ? <p className="hint">{savedNote}</p> : null}
                  </div>
                ) : null}
                <div className="actions-between">
                  <button type="button" className="btn-link" onClick={() => setStep(3)}>Back</button>
                  <button type="button" className="btn-primary" disabled={busy || targets.length < 1} onClick={() => void submitPlan()}>
                    {busy ? "Preparing questions…" : "Review questions"}
                  </button>
                </div>
                {disabledReason ? <p className="hint" style={{ marginTop: 8 }}>{disabledReason}</p> : null}
                <p className="hint" style={{ marginTop: 10 }}>This creates a private draft and questions only. Nothing is called until you explicitly approve on the next screen.</p>
              </section>
            ) : null}
          </div>

          <aside className="wizard-rail panel" aria-label="For this call">
            <p className="eyebrow">For this call</p>
            <div className="summary-row">
              <span className="summary-label">Restaurant</span>
              <span className="summary-value">{branch ? branch.name : "Not chosen yet"}</span>
              {branch && step > 1 ? <button type="button" className="btn-link" onClick={() => setStep(1)}>Change restaurant</button> : null}
            </div>
            <div className="summary-row">
              <span className="summary-label">Menu</span>
              <span className="summary-value">{menu.length > 0 ? `${menu.length} dishes read` : sourceKind === "url" ? "Registered URL" : "Menu photo"}</span>
              {step > 2 && check ? <button type="button" className="btn-link" onClick={() => setStep(2)}>Change menu</button> : null}
            </div>
            <div className="summary-row">
              <span className="summary-label">Dishes</span>
              <span className="summary-value">{chosenLabels.length ? chosenLabels.join(", ") : "None yet"}</span>
              {step > 3 ? <button type="button" className="btn-link" onClick={() => setStep(3)}>Change dishes</button> : null}
            </div>
            <div className="summary-row">
              <span className="summary-label">Topics</span>
              <span className="summary-value">{topicLabels.length ? topicLabels.join(", ") : "None yet"}</span>
            </div>
            <p className="hint" style={{ marginTop: 12 }}>
              Questions only until you review and approve the exact plan on the check page.
            </p>
          </aside>
        </div>
      )}
    </main>
  );
}
