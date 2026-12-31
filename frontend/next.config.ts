import type { NextConfig } from "next";

const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  // Only used by `npm run dev`; the static export is served by FastAPI.
  ...(process.env.NODE_ENV === "development" && {
    rewrites: async () => [{ source: "/api/:path*", destination: "http://127.0.0.1:7550/api/:path*" }],
  }),
};

export default config;
