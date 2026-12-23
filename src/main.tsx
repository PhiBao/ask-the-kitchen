import "@fontsource-variable/fraunces";
import "@fontsource-variable/source-sans-3";
import "./tokens.css";
import "./global.css";
import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Link, Route, Routes, useNavigate } from "react-router";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexReactClient, useConvexAuth, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { SignInButton, SignOutButton } from "./Auth";
import { NewCheck } from "./New";
import { CheckPage } from "./Check";
import { Privacy } from "./Privacy";

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <main className="page">
          <h1 className="page-title">Something went wrong.</h1>
          <p>Reload the page or return to the <a href="/">start</a>.</p>
        </main>
      );
    }
    return this.props.children;
  }
}

function Header() {
  const { user, signIn } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  return (
    <header className="site-header">
      <Link to="/" className="wordmark" aria-label="Ask the Kitchen home">
        <svg className="mark" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <rect width="24" height="24" fill="var(--blue)" />
          <path d="M7 5l2.4 8.2-2.2 3.3" fill="none" stroke="#fffdf8" strokeWidth="2.4" />
          <path d="M14.5 5l2.4 8.2-2.2 3.3" fill="none" stroke="#fffdf8" strokeWidth="2.4" />
        </svg>
        <span>Ask the Kitchen</span>
      </Link>
      <nav className="site-nav" aria-label="Main">
        <Link to="/proof">Examples</Link>
        <Link to="/household">Household</Link>
        <Link to="/privacy">Privacy</Link>
        {isAuthenticated && user ? (
          <span className="who">{user.email ?? "Signed in"} <SignOutButton /></span>
        ) : null}
      </nav>
    </header>
  );
}

function Home() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const mine = useQuery(api.household.mine, isAuthenticated ? {} : "skip");
  const { user } = useAuth();
  const active = mine?.checks?.find((c: any) => !["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"].includes(c.stage));
  return (
    <main className="page">
      <div className="home-grid">
        <div>
          <p className="eyebrow">A question sheet for dinner out</p>
          <h1 className="home-title">Ask about the dish.<br />Ask about the fryer.</h1>
          <p className="lead">
            Choose up to three dishes. Review the questions before an AI calls a participating US restaurant. Read what staff said and what they couldn’t answer.
          </p>
          <div className="actions">
            <Link className="btn-primary" to="/new">Start a check</Link>
            <Link className="btn-link" to="/proof">See a recorded example</Link>
          </div>
          <p className="hint">We don’t tell you what to order. Confirm with staff at the table.</p>
          {!user && !isLoading ? <p className="hint"><SignInButton /> to save private checks and request a call.</p> : null}
          {isAuthenticated && active ? (
            <p className="notice">Continue check · {active.stage} · last update {new Date(active.updatedAt ?? active.createdAt).toLocaleString()} · <Link to={`/check/${active.id}`}>Open</Link></p>
          ) : null}
        </div>
        <aside className="sheet example-sheet" aria-label="Example questions">
          <p className="eyebrow">Before the call · example questions</p>
          <h2 className="dish-title">Fries · wheat</h2>
          <div className="question-row">
            <p className="question-axis">Ingredients</p>
            <p className="question-text">Does the coating contain wheat?</p>
          </div>
          <div className="question-row">
            <p className="question-axis">Shared equipment</p>
            <p className="question-text">Is the fryer also used for foods containing wheat?</p>
          </div>
          <p className="hint">No call placed.</p>
        </aside>
      </div>
    </main>
  );
}

function Callback() {
  const { isLoading } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    if (!isLoading) {
      const t = window.setTimeout(() => navigate("/", { replace: true }), 50);
      return () => window.clearTimeout(t);
    }
  }, [isLoading, navigate]);
  return <main className="page"><p role="status">Signing in…</p></main>;
}

function MissingConfig() {
  return (
    <main className="page">
      <h1 className="page-title">Ask the Kitchen</h1>
      <p>Backend or sign-in configuration is missing for this build.</p>
    </main>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Header />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/new" element={<NewCheck />} />
          <Route path="/check/:id" element={<CheckPage />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/callback" element={<Callback />} />
          <Route path="/proof" element={<main className="page"><h1 className="page-title">Proof</h1><p>Examples appear here after a separately consented call is published.</p></main>} />
          <Route path="/household" element={<main className="page"><h1 className="page-title">Household</h1><p><Link to="/new">Start a new check</Link> or <Link to="/privacy">read the privacy notes</Link>.</p></main>} />
          <Route path="*" element={<main className="page"><h1 className="page-title">Not found</h1><p><Link to="/">Go home</Link></p></main>} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
const workosClientId = import.meta.env.VITE_WORKOS_CLIENT_ID as string | undefined;
const workosRedirect = (import.meta.env.VITE_WORKOS_REDIRECT_URI as string | undefined) ?? `${window.location.origin}/callback`;
const client = convexUrl ? new ConvexReactClient(convexUrl) : null;

let app: React.ReactNode;
if (client && workosClientId) {
  app = (
    <AuthKitProvider clientId={workosClientId} redirectUri={workosRedirect}>
      <ConvexProviderWithAuthKit client={client} useAuth={useAuth}>
        <App />
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  );
} else {
  app = <MissingConfig />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{app}</React.StrictMode>,
);
