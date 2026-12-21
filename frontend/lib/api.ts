import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { BACKEND_URL } from '@/lib/constants/env';
import { compressImage } from '@/lib/compress-image';

const api = axios.create({
  baseURL: `${BACKEND_URL}/api`,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
});

let refreshing: Promise<boolean> | null = null;

/** Renews the session cookies. Everyone who needs it at the same moment shares one request. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${BACKEND_URL}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then((res) => res.ok)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

const goToLogin = () => {
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth/')) {
    window.location.href = '/auth/login';
  }
};

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  if (config.data instanceof FormData) {
    delete config.headers['Content-Type']; // the browser adds the boundary
    const smaller = new FormData();
    for (const [key, value] of config.data.entries()) {
      smaller.append(key, value instanceof File ? await compressImage(value) : value);
    }
    config.data = smaller;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const request = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (error.response?.status !== 401 || !request) return Promise.reject(error);

    if (!request._retry) {
      request._retry = true;
      const renewed = await refreshSession().catch(() => null);
      if (renewed) return api(request);
      if (renewed === null) return Promise.reject(error); // offline: keep the person signed in
    }
    goToLogin();
    return Promise.reject(error);
  }
);

/** The message that the server wrote for the person, if there is one. */
export function errorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    if (!error.response) return 'Network error. Please check your connection.';
    return error.response.data?.error || error.response.data?.message || fallback;
  }
  return fallback;
}

export default api;
