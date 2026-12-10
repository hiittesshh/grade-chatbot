import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Hanken_Grotesk, Libre_Caslon_Display } from "next/font/google";
import "./globals.css";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"], display: "swap" });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });
// The candidate screens (Loom): Caslon for headings, Hanken Grotesk for everything else.
const caslon = Libre_Caslon_Display({ variable: "--font-caslon", weight: "400", subsets: ["latin"], display: "swap" });
const hanken = Hanken_Grotesk({ variable: "--font-hanken", weight: ["400", "500", "600"], subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "Chat with Grade",
  description: "A chat with Grade's AI assistant, the first step in applying to Grade.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#fcfcfd", colorScheme: "light" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${caslon.variable} ${hanken.variable} h-full`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
