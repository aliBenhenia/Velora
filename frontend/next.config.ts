import type { NextConfig } from 'next';

// In production the host sends /api, /uploads and /ws to the backend (see vercel.json and nginx).
// `next dev` has nothing in front of it, so it forwards them itself.
const backend = process.env.BACKEND_ORIGIN || 'http://localhost:5000';

const nextConfig: NextConfig = {
  transpilePackages: ['date-fns'],
  images: {
    // Photos are already resized in the browser before upload.
    unoptimized: true,
  },
  async rewrites() {
    if (process.env.VERCEL) return [];
    return ['/api/:path*', '/uploads/:path*', '/google/callback'].map((source) => ({
      source,
      destination: `${backend}${source}`,
    }));
  },
};

export default nextConfig;
