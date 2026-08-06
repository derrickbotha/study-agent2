/** @type {import('next').NextConfig} */
// Rewrites are resolved by the Next.js *server*, so this must be reachable from
// inside the container — in Compose that is the service name (http://api:8002),
// not localhost, which would resolve to the frontend container itself.
// NEXT_PUBLIC_BACKEND_URL is a browser-facing value and is the wrong default
// here; it is kept only as a fallback for local non-Docker development.
const BACKEND = process.env.BACKEND_INTERNAL_URL
  || process.env.NEXT_PUBLIC_BACKEND_URL
  || 'http://localhost:8002'

const nextConfig = {
  images: {
    domains: ['fonts.googleapis.com'],
  },

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options',  value: 'nosniff' },
          { key: 'X-Frame-Options',         value: 'DENY' },
          { key: 'X-XSS-Protection',        value: '1; mode=block' },
          { key: 'Referrer-Policy',         value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy',      value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },

  async rewrites() {
    return [
      {
        source:      '/api/v1/:path*',
        destination: `${BACKEND}/api/v1/:path*`,
      },
      {
        source:      '/uploads/:path*',
        destination: `${BACKEND}/uploads/:path*`,
      },
    ]
  },
}

module.exports = nextConfig
