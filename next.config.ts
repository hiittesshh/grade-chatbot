import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Lets testers on the office network open the dev server by IP (dev only; no effect in production).
  allowedDevOrigins: ["192.168.1.4", "192.168.1.*"],
  devIndicators: false, // the badge covers the page when HR tests on the office network
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    serverActions: { bodySizeLimit: "6mb" },
  },
  async redirects() {
    // The second chat design (/s4b) was removed; its links were shared with HR and candidates.
    return [
      { source: "/s4b", destination: "/s4", permanent: false },
      { source: "/s4b/:id", destination: "/s4/:id", permanent: false },
    ];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
