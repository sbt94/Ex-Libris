import { useEffect, useMemo, useState } from "react";
import { readAuthConfig } from "./auth/config";
import { getIdToken, handleCallback, isLoggedIn, login, logout } from "./auth/pkce";

type Status = "loading" | "anonymous" | "authed" | "no-auth-configured";

// Wraps the app. When Cognito env vars are absent (mock mode) it just renders
// children. When they're set, it handles the OAuth code callback, checks for
// a valid session, and either shows the login screen or the app + a logout FAB.
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const cfg = useMemo(() => readAuthConfig(), []);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    (async () => {
      if (!cfg) { setStatus("no-auth-configured"); return; }
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.has("code")) {
          const ok = await handleCallback(cfg);
          if (ok) { setStatus("authed"); return; }
        }
        if (!isLoggedIn()) { setStatus("anonymous"); return; }
        const tok = await getIdToken(cfg);
        setStatus(tok ? "authed" : "anonymous");
      } catch (err) {
        console.error("auth init failed", err);
        setStatus("anonymous");
      }
    })();
  }, [cfg]);

  if (status === "loading") return <SplashScreen text="פותח את הספרייה…" />;
  if (status === "anonymous" && cfg) return <LoginScreen onLogin={() => login(cfg)} />;

  return (
    <>
      {children}
      {status === "authed" && cfg && <LogoutFab onClick={() => logout(cfg)} />}
    </>
  );
}

function SplashScreen({ text }: { text: string }) {
  return (
    <div style={splashStyle}>
      <style>{SPLASH_CSS}</style>
      <p className="xl-empty" style={{ fontFamily: "'Frank Ruhl Libre', serif" }}>{text}</p>
    </div>
  );
}

function LoginScreen({ onLogin }: { onLogin: () => void }) {
  return (
    <div style={splashStyle}>
      <style>{SPLASH_CSS}</style>
      <div style={cardStyle}>
        <div style={brandStyle}>Ex Libris</div>
        <div style={brandSubStyle}>הספרים שלך, ולאן הם נודדים</div>
        <p style={{ marginBottom: 20, fontFamily: "'Frank Ruhl Libre', serif", fontSize: 16, color: "#6f6653" }}>
          התחבר כדי לפתוח את הספרייה האישית שלך.
        </p>
        <button onClick={onLogin} style={ctaStyle}>כניסה או הרשמה</button>
      </div>
    </div>
  );
}

function LogoutFab({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} style={fabStyle} title="יציאה">יציאה</button>
  );
}

const splashStyle: React.CSSProperties = {
  minHeight: "100vh",
  background: "#ece5d4",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 20,
};
const cardStyle: React.CSSProperties = {
  background: "#fbf8ef",
  border: "1px solid #d8cfb8",
  borderRadius: 5,
  padding: 32,
  maxWidth: 380,
  width: "100%",
  boxShadow: "0 20px 50px rgba(30,20,5,.15)",
  textAlign: "center",
};
const brandStyle: React.CSSProperties = {
  fontFamily: "'Fraunces', serif",
  fontWeight: 900,
  fontSize: 34,
  color: "#2c4a3b",
  letterSpacing: ".5px",
};
const brandSubStyle: React.CSSProperties = {
  fontFamily: "'Heebo', sans-serif",
  fontSize: 12,
  color: "#8a7f66",
  marginTop: 6,
  marginBottom: 22,
};
const ctaStyle: React.CSSProperties = {
  background: "#c39a3e",
  color: "#2a2410",
  border: "none",
  padding: "13px 20px",
  borderRadius: 2,
  fontFamily: "'Heebo', sans-serif",
  fontWeight: 700,
  fontSize: 15,
  width: "100%",
  cursor: "pointer",
};
const fabStyle: React.CSSProperties = {
  position: "fixed",
  bottom: 16,
  insetInlineStart: 16,
  background: "#23281f",
  color: "#ece5d4",
  border: "none",
  padding: "10px 14px",
  borderRadius: 20,
  fontFamily: "'Heebo', sans-serif",
  fontSize: 13,
  cursor: "pointer",
  zIndex: 40,
  boxShadow: "0 4px 12px rgba(0,0,0,.2)",
};
const SPLASH_CSS = `.xl-empty{font-style:italic; color:#7a715c; font-size:16px;}`;
