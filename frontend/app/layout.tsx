import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "RescueGrid (simulation)",
  description: "Flood response digital twin of Vadodara. Simulation only, not for real rescue decisions.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#101a22" };

// Runs before the first paint so the chosen colours never flash.
const THEME = `try{document.documentElement.dataset.theme=JSON.parse(localStorage.getItem("rescuegrid.prefs")||"{}").theme||"night"}catch{}`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" data-theme="night" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head><body>{children}</body></html>;
}
