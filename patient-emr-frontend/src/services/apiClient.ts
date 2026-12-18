import axios, { AxiosInstance, AxiosResponse } from 'axios';

// Relative by default so the page can be served from any origin (CRA "proxy" in dev,
// or a reverse proxy in front of the build) without the browser calling localhost directly.
const API_BASE_URL = process.env.REACT_APP_API_URL || '/api';
const TOKEN_KEY = process.env.REACT_APP_JWT_STORAGE_KEY || 'emr_auth_token';

// Create axios instance
const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor — attach token
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor — handle auth errors
apiClient.interceptors.response.use(
  (response: AxiosResponse) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Clear token and redirect to login
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem('emr_user');
      // Dispatch custom event for auth context to handle
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    return Promise.reject(error);
  }
);

export { apiClient, TOKEN_KEY };
export default apiClient;
