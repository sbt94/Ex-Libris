// Reads the app's Cognito + API config from one of two sources, in order:
//   1. window.__EXLIBRIS_CONFIG__ — injected by CDK's BucketDeployment at deploy
//      time via /config.js. This is how the cloud deployment provides the values;
//      changing environments (e.g., staging) needs only a redeploy, not a rebuild.
//   2. import.meta.env.VITE_* — populated at Vite build time from .env.local.
//      Used only for local dev when there's no /config.js source of truth.
// If neither yields a full config, the app runs in mock mode (localStorage-only).

export interface AuthConfig {
  userPoolId: string;
  clientId: string;
  domain: string;
  apiBaseUrl: string;
}

declare global {
  interface Window {
    __EXLIBRIS_CONFIG__?: {
      apiBaseUrl?: string;
      userPoolId?: string;
      clientId?: string;
      domain?: string;
    } | null;
  }
}

export function readAuthConfig(): AuthConfig | null {
  const runtime = window.__EXLIBRIS_CONFIG__;
  if (runtime && runtime.apiBaseUrl && runtime.userPoolId && runtime.clientId && runtime.domain) {
    return runtime as AuthConfig;
  }
  const env = import.meta.env;
  const userPoolId = env.VITE_COGNITO_USER_POOL_ID;
  const clientId = env.VITE_COGNITO_CLIENT_ID;
  const domain = env.VITE_COGNITO_DOMAIN;
  const apiBaseUrl = env.VITE_API_BASE_URL;
  if (!userPoolId || !clientId || !domain || !apiBaseUrl) return null;
  return { userPoolId, clientId, domain, apiBaseUrl };
}

export function callbackUrl(): string {
  return window.location.origin + "/";
}
