import "@fontsource-variable/fraunces";
import "@fontsource-variable/source-sans-3";
import "./tokens.css";
import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexReactClient, useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { SignInButton, SignOutButton } from "./Auth";

function Shell() {
  const health = useQuery(api.health.get);
  const { isAuthenticated, isLoading } = useConvexAuth();
  const mine = useQuery(api.household.mine, isAuthenticated ? {} : "skip");
  const createHome = useMutation(api.household.create);
  const [consent, setConsent] = useState({ adult: false, collection: false, sharing: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <main style={{ padding: 32, maxWidth: 720, margin: "0 auto" }}>
      <h1 style={{ fontFamily: "var(--serif)" }}>Ask the Kitchen</h1>
      <p>Real-time backend: {health ? health.stage : "connecting…"}</p>
      {isLoading ? (
        <p>Checking sign-in…</p>
      ) : isAuthenticated ? (
        <section>
          <p>Signed in. <SignOutButton /></p>
          {mine === undefined ? (
            <p>Loading household…</p>
          ) : mine ? (
            <p>Household ready ({mine.role}). Saved sets: {mine.sets.length}.</p>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true); setError("");
                try {
                  await createHome({
                    adultConfirm: consent.adult,
                    collectionOptIn: consent.collection,
                    sharingConsent: consent.sharing,
                  });
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Could not create household");
                } finally { setBusy(false); }
              }}
            >
              <label><input type="checkbox" checked={consent.adult} onChange={(e) => setConsent({ ...consent, adult: e.target.checked })} /> I confirm I am an adult.</label><br />
              <label><input type="checkbox" checked={consent.collection} onChange={(e) => setConsent({ ...consent, collection: e.target.checked })} /> I agree my ingredient selections may be processed to prepare restaurant questions.</label><br />
              <label><input type="checkbox" checked={consent.sharing} onChange={(e) => setConsent({ ...consent, sharing: e.target.checked })} /> I separately agree to share selected topics with a participating restaurant.</label><br />
              <button type="submit" className="btn-primary" disabled={busy || !consent.adult || !consent.collection || !consent.sharing}>Create household</button>
              {error ? <p role="alert">{error}</p> : null}
            </form>
          )}
        </section>
      ) : (
        <SignInButton />
      )}
    </main>
  );
}

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
const workosClientId = import.meta.env.VITE_WORKOS_CLIENT_ID as string | undefined;
const workosRedirect = (import.meta.env.VITE_WORKOS_REDIRECT_URI as string | undefined) ??
  `${window.location.origin}/callback`;
const client = convexUrl ? new ConvexReactClient(convexUrl) : null;

let app: React.ReactNode;
if (client && workosClientId) {
  app = (
    <AuthKitProvider clientId={workosClientId} redirectUri={workosRedirect}>
      <ConvexProviderWithAuthKit client={client} useAuth={useAuth}>
        <Shell />
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  );
} else if (client) {
  app = <Shell />;
} else {
  app = (
    <main style={{ padding: 32 }}>
      <h1>Ask the Kitchen</h1>
      <p>Backend not configured.</p>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{app}</React.StrictMode>,
);
