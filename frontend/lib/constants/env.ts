// Empty means "same address as the page", which is how the site is deployed.
export const BACKEND_URL = (process.env.NEXT_PUBLIC_BASE_URL ?? '').replace(/\/$/, '');

export const getWebSocketUrl = (): string => {
  if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL;
  const base = BACKEND_URL || window.location.origin;
  return `${base.replace(/^http/, 'ws')}/ws`;
};
