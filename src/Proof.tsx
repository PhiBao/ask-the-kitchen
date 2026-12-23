import { Link } from "react-router";

export function ProofPage() {
  return (
    <main className="sheet page-frame">
      <header className="page-head">
        <p className="eyebrow">Examples</p>
        <h1 className="page-title">Inspect a call or try a real menu</h1>
        <p className="lead">A published call is dated and separately consented. A menu plan makes questions only — no restaurant is called.</p>
      </header>
      <div className="proof-grid">
        <div className="proof-empty" id="published">
          <h2>No calls published yet.</h2>
          <p>Nothing is shown here until a complete call is reviewed for publication and the restaurant has agreed to share those words.</p>
          <p>We never seed fictional testimony as an example. A public example appears only after a real call clears review.</p>
        </div>
        <div className="proof-empty" id="plan">
          <h2>Plan questions from a menu</h2>
          <p>Guest planning for a real registered menu is being prepared. To start a private check with a participating branch, <Link className="btn-link" to="/new">make a question sheet</Link>.</p>
        </div>
      </div>
    </main>
  );
}
