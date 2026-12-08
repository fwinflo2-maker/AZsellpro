import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["pdfkit"],
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  cacheComponents: true,
  // Imports Excel/CSV/Sage, logos et papier à en-tête envoyés en base64.
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
  },
  partialPrefetching: true,
  images: {
    unoptimized: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
