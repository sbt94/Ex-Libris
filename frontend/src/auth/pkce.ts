import type { AuthConfig } from "./config";
import { callbackUrl } from "./config";

// Minimal PKCE OAuth-code client for Cognito Hosted UI. About 100 lines of
// browser-native code — no aws-amplify dependency, so the frontend bundle
// stays small. Tokens live in localStorage.

const STORE_TOKENS = "exlibris:tokens";
const STORE_VERIFIER = "exlibris:pkce_verifier";
const STORE_STATE = "exlibris:pkce_state";

interface Tokens {
  idToken: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
}

function randomString(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}
function base64Url(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const byte of b) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

function saveTokens(t: Tokens): void {
  localStorage.setItem(STORE_TOKENS, JSON.stringify(t));
}
function loadTokens(): Tokens | null {
  const raw = localStorage.getItem(STORE_TOKENS);
  return raw ? (JSON.parse(raw) as Tokens) : null;
}
function clearTokens(): void {
  localStorage.removeItem(STORE_TOKENS);
}

export async function login(cfg: AuthConfig): Promise<void> {
  const verifier = randomString();
  const challenge = base64Url(await sha256(verifier));
  const state = randomString(16);
  localStorage.setItem(STORE_VERIFIER, verifier);
  localStorage.setItem(STORE_STATE, state);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: callbackUrl(),
    scope: "openid email profile",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  window.location.href = `https://${cfg.domain}/oauth2/authorize?${params}`;
}

export async function handleCallback(cfg: AuthConfig): Promise<boolean> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code) return false;
  const expected = localStorage.getItem(STORE_STATE);
  if (!state || state !== expected) {
    console.warn("PKCE state mismatch — ignoring callback");
    return false;
  }
  const verifier = localStorage.getItem(STORE_VERIFIER);
  if (!verifier) return false;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: cfg.clientId,
    code,
    redirect_uri: callbackUrl(),
    code_verifier: verifier,
  });
  const res = await fetch(`https://${cfg.domain}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const data = await res.json();
  saveTokens({
    idToken: data.id_token,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  });
  localStorage.removeItem(STORE_VERIFIER);
  localStorage.removeItem(STORE_STATE);
  // Strip the ?code + ?state from the URL so a reload doesn't retry.
  window.history.replaceState({}, "", window.location.pathname);
  return true;
}

async function refresh(cfg: AuthConfig, refreshToken: string): Promise<Tokens | null> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: cfg.clientId,
    refresh_token: refreshToken,
  });
  const res = await fetch(`https://${cfg.domain}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) return null;
  const data = await res.json();
  const next: Tokens = {
    idToken: data.id_token,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? refreshToken,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };
  saveTokens(next);
  return next;
}

export async function getIdToken(cfg: AuthConfig): Promise<string | null> {
  const t = loadTokens();
  if (!t) return null;
  if (Date.now() < t.expiresAt) return t.idToken;
  const refreshed = await refresh(cfg, t.refreshToken);
  return refreshed?.idToken ?? null;
}

export function isLoggedIn(): boolean {
  return loadTokens() !== null;
}

export function logout(cfg: AuthConfig): void {
  clearTokens();
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    logout_uri: callbackUrl(),
  });
  window.location.href = `https://${cfg.domain}/logout?${params}`;
}
