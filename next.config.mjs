/** @type {import('next').NextConfig} */
// Static security headers. The Content-Security-Policy is per request (nonce) and set in src/proxy.ts.
const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
];

const isVercelBuild = process.env.VERCEL === "1";

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Standalone output is for the minimal Docker image; Vercel supplies its own build adapter.
  output: isVercelBuild ? undefined : "standalone",
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Authenticated content must not be cached or shown by the back button after sign-out.
      { source: "/((?!_next/static|_next/image|favicon.ico).*)", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
  serverExternalPackages: ["@prisma/client", ".prisma/client"],
};

export default nextConfig;
