import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/500.css";
import "../../frontend/styles/tokens.css";
import "../../frontend/styles/kit.css";
import "./site.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { Footer, Header } from "~/components/frame";

const DISPLAY = new URL("@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2", import.meta.url).href;
const TEXT = new URL("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", import.meta.url).href;

export const metadata: Metadata = {
  title: { default: "RescueGrid: see the situation, coordinate the response", template: "%s | RescueGrid" },
  description: "A simulated flood response for one real city: drone footage in, rescue missions that two people have checked out. Open source, for practice only.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#080e13", colorScheme: "dark" };

export default function Layout({ children }: { children: ReactNode }) {
  for (const f of [DISPLAY, TEXT]) preload(f, { as: "font", type: "font/woff2", crossOrigin: "" });
  return (
    <html lang="en">
      <body>
        <Header />
        <main id="main">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
