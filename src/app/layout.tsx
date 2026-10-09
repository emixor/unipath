import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ThemeBoot } from "@/components/theme-boot";

// Every route must render per-request: the edge proxy (src/proxy.ts) mints a
// fresh CSP nonce per response and stamps the CSP onto the request headers —
// Next.js only injects that nonce into its bootstrap scripts for dynamically
// rendered output. Under a statically prerendered page the script tags carry
// no nonce, the production policy (`'nonce-…' 'strict-dynamic'`, no
// `unsafe-inline`) blocks them all, and the app can never hydrate — found
// exactly that way on the first production deployment (boot splash forever,
// zero console errors). This app is fully personalized behind auth anyway,
// so per-request rendering costs nothing meaningful.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "UniPath — Every student's road to university",
  description:
    "UniPath is a free, open-source platform that raises your odds of university admission and scholarships — roadmaps, a global Atlas of universities, AI coaching and a community that walks with you.",
  applicationName: "UniPath",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  themeColor: "#14524B",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased bg-background text-foreground min-h-screen">
        <ThemeBoot />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
