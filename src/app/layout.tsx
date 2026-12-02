import type { Metadata } from "next";
import "./globals.css";
import { PhoenixProvider } from "@/context/PhoenixContext";
import { MotionConfig } from "framer-motion";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "PROJECT PHOENIX — Discover. Develop. Demonstrate. Become.",
  description:
    "AI-powered continuous student development, career discovery, and consent-based employment ecosystem from Class 6 to Employment.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased bg-lavender-50 text-navy">
        <MotionConfig reducedMotion="user">
          <PhoenixProvider>{children}</PhoenixProvider>
        </MotionConfig>
      </body>
    </html>
  );
}
