import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

// Fetch runtime config before mounting. On the cloud deploy, CDK writes
// /config.json to the S3 bucket with the Cognito + API values — the app
// picks them up here and stashes them where readAuthConfig() finds them.
// Local dev has no /config.json; the fetch fails silently and we fall through
// to VITE_* env vars from .env.local (or mock mode if those are also absent).
async function loadRuntimeConfig(): Promise<void> {
  try {
    const res = await fetch("/config.json", { cache: "no-cache" });
    if (res.ok) {
      window.__EXLIBRIS_CONFIG__ = await res.json();
    }
  } catch {
    /* no runtime config — falls back to env vars */
  }
}

loadRuntimeConfig().then(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
