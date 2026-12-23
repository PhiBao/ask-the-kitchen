import "@fontsource/tinos/400.css";
import "@fontsource/tinos/700.css";
import "@fontsource/arimo/400.css";
import "@fontsource/arimo/700.css";
import "./tokens.css";
import "./global.css";
import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Link, Outlet, Route, Routes, useLocation, useNavigate } from "react-router";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexReactClient, useConvexAuth } from "convex/react";
import { api } from "../convex/_generated/api";
import { SignOutButton } from "./Auth";
import { Home } from "./Home";
import { NewCheck } from "./New";
import { CheckPage } from "./Check";
import { Privacy } from "./Privacy";
import { HouseholdPage } from "./Household";
import { ProofPage } from "./Proof";
import { PassPage } from "./Pass";
import { initMonitor, reportError } from "./monitor";

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    reportError("render", { stage: "app" });
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="sheet page-frame">
          <section className="panel state-panel">
            <p className="eyebrow">Ask the Kitchen</p>
            <h1 className="page-title">Something went wrong.</h1>
            <p className="lead">Reload the page or return to the <a href="/">start</a>.</p>
          </section>
        </div>
      );
    }
    return this.props.children;
  }
}

function Header() {
  const { user, signIn, isLoading } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  return (
    <div className="top-band">
      <header className="masthead">
        <div className="sheet masthead-inner">
          <Link to="/" className="wordmark">Ask the Kitchen</Link>
          <div className="masthead-right">
            <nav className="nav-links" aria-label="Primary">
              <Link to="/proof">Examples</Link>
              <Link to="/household">Household</Link>
              <Link to="/privacy">Privacy</Link>
            </nav>
            <div className="account-group">
              {isAuthenticated && user ? (
                <>
                  <span className="account-email" title={user.email ?? undefined}>{user.email ?? "Signed in"}</span>
                  <SignOutButton />
                </>
              ) : !isLoading ? (
                <button type="button" className="btn-signout" onClick={() => void signIn()}>Sign in</button>
              ) : (
                <span className="btn-signout" aria-hidden="true">Sign in</span>
              )}
            </div>
          </div>
        </div>
      </header>
    </div>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="sheet">
        <p className="footer-note">
          We don’t tell you what to order. Confirm with staff at the table.
          <span className="footer-brand">Ask the Kitchen</span>
        </p>
      </div>
    </footer>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function SiteLayout() {
  return (
    <>
      <ScrollToTop />
      <Header />
      <Outlet />
      <Footer />
    </>
  );
}

function Callback() {
  const { isLoading } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    if (!isLoading) {
      const dest = window.sessionStorage.getItem("atk_invite") ? "/household" : "/";
      const t = window.setTimeout(() => navigate(dest, { replace: true }), 50);
      return () => window.clearTimeout(t);
    }
  }, [isLoading, navigate]);
  return (
    <div className="sheet page-frame">
      <section className="panel state-panel" role="status">
        <p className="eyebrow">Ask the Kitchen</p>
        <h1 className="page-title">Signing in…</h1>
        <p className="lead">Returning you to your question sheet.</p>
      </section>
    </div>
  );
}

function NotFound() {
  return (
    <div className="sheet page-frame">
      <section className="panel state-panel">
        <p className="eyebrow">Ask the Kitchen</p>
        <h1 className="page-title">That page isn’t here.</h1>
        <p className="lead"><Link to="/">Go to the start</Link> or <Link to="/new">start a check</Link>.</p>
      </section>
    </div>
  );
}

function MissingConfig() {
  return (
    <div className="sheet page-frame">
      <section className="panel state-panel">
        <p className="eyebrow">Ask the Kitchen</p>
        <h1 className="page-title">This build is not configured.</h1>
        <p className="lead">Backend or sign-in configuration is missing for this build.</p>
      </section>
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/p" element={<PassPage />} />
          <Route path="/p/:token" element={<PassPage />} />
          <Route element={<SiteLayout />}>
            <Route path="/" element={<Home />} />
            <Route path="/new" element={<NewCheck />} />
            <Route path="/check/:id" element={<CheckPage />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/callback" element={<Callback />} />
            <Route path="/proof" element={<ProofPage />} />
            <Route path="/household" element={<HouseholdPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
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
    <AuthKitProvider clientId={workosClientId} redirectUri={workosRedirect} devMode>
      <ConvexProviderWithAuthKit client={client} useAuth={useAuth}>
        <App />
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  );
} else {
  app = <MissingConfig />;
}

initMonitor();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{app}</React.StrictMode>,
);
