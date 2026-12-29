import type { Metadata, Viewport } from "next";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "RescueGrid (simulation)",
  description: "Flood response digital twin of Vadodara. Simulation only, not for real rescue decisions.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#c4441c" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
