import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ThemeBoot } from "@/components/theme-boot";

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
