import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "export",
  // Keep Next from writing instruction files into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  trailingSlash: true,
  reactStrictMode: true,
  // The 3D city, the colours and the mark come from the app, in ../frontend. Both must share one copy of React and of three.
  turbopack: {
    root: path.join(import.meta.dirname, ".."),
    resolveAlias: Object.fromEntries(["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "three", "three/examples/jsm/geometries/RoundedBoxGeometry.js"].map((m) => [m, `./node_modules/${m === "three" ? "three/build/three.module.js" : m}`])),
  },
  // Set SITE_BASE=/rescuegrid when the site is served from a sub-path, as on GitHub Pages.
  basePath: process.env.SITE_BASE ?? "",
  env: { NEXT_PUBLIC_BASE: process.env.SITE_BASE ?? "" },
};

export default config;
