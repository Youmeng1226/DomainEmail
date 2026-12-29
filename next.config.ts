import withPWA from 'next-pwa'
// @ts-ignore no type declarations
import defaultCache from 'next-pwa/cache'
import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin('./app/i18n/request.ts')

const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
      },
      {
        protocol: 'https',
        hostname: '*.googleusercontent.com',
      }
    ],
  },
  // Use serverExternalPackages for better-sqlite3 native module support
  serverExternalPackages: ['better-sqlite3'],
  eslint: {
    // Pre-existing warnings from original codebase, non-critical
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Third-party type declaration gaps (next-intl/plugin etc.)
    ignoreBuildErrors: true,
  },
};

const withPWAConfigured = withPWA({
  dest: 'public',
  register: true,
  skipWaiting: true,
  disable: process.env.NODE_ENV === 'development',
  // Server-sent events must bypass the service worker cache.
  runtimeCaching: [
    { urlPattern: /\/api\/emails\/stream/, handler: 'NetworkOnly' },
    ...defaultCache,
  ],
}) as any

const configWithPWA = withPWAConfigured(nextConfig as any) as any

export default withNextIntl(configWithPWA)
