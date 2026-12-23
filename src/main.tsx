import "@fontsource-variable/fraunces";
import "@fontsource-variable/source-sans-3";
import "./tokens.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { ConvexProvider, ConvexReactClient, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";

function HealthProbe() {
  const health = useQuery(api.health.get);
  return (
    <main style={{ padding: 32, maxWidth: 720, margin: "0 auto" }}>
      <h1 style={{ fontFamily: "var(--serif)" }}>Ask the Kitchen</h1>
      <p>Real-time backend: {health ? health.stage : "connecting…"}</p>
    </main>
  );
}

const url = import.meta.env.VITE_CONVEX_URL as string | undefined;
const client = url ? new ConvexReactClient(url) : null;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {client ? (
      <ConvexProvider client={client}>
        <HealthProbe />
      </ConvexProvider>
    ) : (
      <main style={{ padding: 32 }}>
        <h1>Ask the Kitchen</h1>
        <p>Backend not configured.</p>
      </main>
    )}
  </React.StrictMode>,
);
