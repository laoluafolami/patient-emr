import axios, { AxiosInstance, AxiosResponse } from 'axios';

// Relative by default so the page can be served from any origin (CRA "proxy" in dev,
// or a reverse proxy in front of the build) without the browser calling localhost directly.
const API_BASE_URL = process.env.REACT_APP_API_URL || '/api';
const TOKEN_KEY = process.env.REACT_APP_JWT_STORAGE_KEY || 'emr_auth_token';
// Server-reported session expiry (ISO string), kept per tab so the inactivity countdown survives a reload.
export const SESSION_EXPIRES_KEY = 'emr_session_expires_at';
// Set when a request with a token comes back 401 so the login page can explain why the user is there.
export const SESSION_NOTICE_KEY = 'emr_session_notice';

// Create axios instance
const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// How long without any pointer/keyboard/wheel input before the SPA treats itself as idle.
const USER_IDLE_MS = 60_000;
let lastUserInputAt = Date.now();
if (typeof window !== 'undefined') {
  const markActive = () => {
    lastUserInputAt = Date.now();
  };
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove', 'scroll'].forEach((evt) =>
    window.addEventListener(evt, markActive, { passive: true, capture: true })
  );
}

// Request interceptor — attach token
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // Tells the API which origin the page is really served from, so links it builds
    // (invite, password reset) point back at the app the user is looking at — not at
    // a configured FRONTEND_URL that may be unreachable (workspace preview, dev proxy).
    if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
      config.headers['X-App-Origin'] = window.location.origin;
    }
    // Background polls (queues, inbox, badges) from an unattended tab must not slide the
    // server-side session expiry, so an idle workstation still signs itself out.
    if (config.method === 'get' && Date.now() - lastUserInputAt > USER_IDLE_MS) {
      config.headers['X-Background'] = '1';
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor — track session expiry and handle auth errors
apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    const expiresAt = response.headers?.['x-session-expires-at'];
    if (expiresAt) {
      try {
        sessionStorage.setItem(SESSION_EXPIRES_KEY, expiresAt);
      } catch {
        // Storage can be unavailable (private mode); the header event below still updates the timer.
      }
      window.dispatchEvent(new CustomEvent('session:expiry', { detail: { expiresAt } }));
    }
    return response;
  },
  (error) => {
    if (error.response?.status === 401) {
      const hadToken = !!localStorage.getItem(TOKEN_KEY);
      // Clear token and redirect to login
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem('emr_user');
      if (hadToken) {
        try {
          // Distinguish "your session ran out" from "this session was signed out elsewhere".
          const serverMessage = String(error.response?.data?.message || '');
          sessionStorage.removeItem(SESSION_EXPIRES_KEY);
          sessionStorage.setItem(SESSION_NOTICE_KEY, /not found/i.test(serverMessage) ? 'revoked' : 'expired');
        } catch {
          // ignore
        }
      }
      // Dispatch custom event for auth context to handle
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    return Promise.reject(error);
  }
);

export { apiClient, TOKEN_KEY };
export default apiClient;
