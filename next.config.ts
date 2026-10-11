import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Vercel: ikutkan file SQLite ke bundle function (db.ts menyalinnya ke /tmp saat cold start)
  outputFileTracingIncludes: {
    "/**": ["./db/custom.db"],
  },
};

export default nextConfig;
