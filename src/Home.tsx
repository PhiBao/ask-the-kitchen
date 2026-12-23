import { useQuery } from "convex/react";
import { Link } from "react-router";
import { useConvexAuth } from "convex/react";
import { api } from "../convex/_generated/api";
import { phaseLabel } from "./Sheet";

const TERMINAL = ["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"];

export function Home() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const mine = useQuery(api.household.mine, isAuthenticated ? {} : "skip");
  const active = mine?.checks?.find((c: any) => !TERMINAL.includes(c.stage));

  return (
    <main className="sheet home-main">
      <div className="home-grid">
        <div>
          {active ? (
            <section className="panel continue-card" aria-label="Continue check">
              <p className="eyebrow">Continue check</p>
              <p className="continue-title">{phaseLabel(active.stage)}</p>
              <p className="hint">Last update {new Date(active.updatedAt ?? active.createdAt).toLocaleString()}</p>
              <div className="continue-actions">
                <Link className="btn-primary" to={`/check/${active.id}`}>Open check</Link>
                <Link className="btn-link" to="/household">All previous checks</Link>
              </div>
            </section>
          ) : null}

          <div className={active ? "home-example" : ""}>
            <p className="hero-eyebrow">A question sheet for dinner out</p>
            <h1 className="hero-title">Ask about the dish.<br />Ask about the fryer.</h1>
            <p className="hero-lead">
              Choose up to three dishes. Review the questions before an AI calls a participating US restaurant.
              Read what staff said and what they couldn’t answer.
            </p>
            <div className="actions home-actions">
              <Link className="btn-primary" to="/new?fresh=1">Start a check</Link>
              <Link className="btn-link" to="/proof">Try a menu without calling</Link>
            </div>
            <p className="home-note">
              We don’t tell you what to order. Confirm with staff at the table.
            </p>
            {!isAuthenticated && !isLoading ? (
              <p className="home-note" style={{ marginTop: 12 }}>
                <Link className="btn-link" to="/household">Sign in</Link> to save private checks and request a call.
              </p>
            ) : null}
          </div>
        </div>

        <aside className="home-aside" aria-label="Example questions">
          <div className="panel example-card">
            <p className="eyebrow">Before the call · example questions</p>
            <h2 className="dish-title">Fries · wheat</h2>
            <div className="example-q">
              <span className="axis-label">Ingredients</span>
              <p className="question-text">Does the coating contain wheat?</p>
            </div>
            <div className="example-q">
              <span className="axis-label">Shared equipment</span>
              <p className="question-text">Is the fryer also used for foods containing wheat?</p>
            </div>
            <p className="hint" style={{ marginTop: 12 }}>No call placed.</p>
          </div>
        </aside>
      </div>
    </main>
  );
}
