import axios from "axios";
import { guardSession } from "@/lib/sessionGuard";

declare global {
  interface Window {
    ENV: {
      VITE_API_URL: string;
      VITE_OLLAMA_API_URL: string;
      VITE_IDENTITY_PROVIDER: string;
    };
  }
}

const getApiUrl = (): string =>
  window.ENV?.VITE_API_URL || import.meta.env.VITE_API_URL || "";

// Creating an instance for axios to be used by the token interceptor service
const instance = guardSession(
  axios.create({
    // Cookie-only (Phase 14): the session cookie is the API credential.
    withCredentials: true,
    baseURL: `${getApiUrl()}/`,
    headers: {
      "Content-Type": "application/json",
    },
  }),
);

export const portalApiClient = guardSession(
  axios.create({
    // Cookie-only (Phase 14): the session cookie is the API credential.
    withCredentials: true,
    baseURL: getApiUrl(),
    headers: {
      "Content-Type": "application/json",
    },
  }),
);

export default instance;
