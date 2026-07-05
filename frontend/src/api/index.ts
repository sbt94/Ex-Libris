// Chooses between the in-memory mock and the real HTTP client based on whether
// VITE_COGNITO_* + VITE_API_BASE_URL are set. Mock is the default so
// `npm run dev` works with no AWS setup.

import { api as mock } from "./client";
import { HttpClient } from "./http";
import { readAuthConfig } from "../auth/config";
import type { ApiClient } from "./client";

function makeClient(): ApiClient {
  const cfg = readAuthConfig();
  if (!cfg) return mock;
  return new HttpClient(cfg);
}

export const api: ApiClient = makeClient();
export type { ApiClient } from "./client";
