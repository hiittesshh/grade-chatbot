import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono, Instrument_Sans, Newsreader, Poppins } from "next/font/google";
import "./globals.css";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"], display: "swap" });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });
// The candidate screens: Bricolage Grotesque for the questions and headlines, Instrument Sans for everything else.
const instrument = Instrument_Sans({ variable: "--font-instrument", subsets: ["latin"], display: "swap" });
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], display: "swap" });
// Stage 2 hiring dashboard look (admin and candidate screens): Newsreader for titles and big numerals.
const newsreader = Newsreader({ variable: "--font-newsreader", weight: ["400", "500", "600"], subsets: ["latin"], display: "swap" });
// Grade Capital's wordmark only (a geometric bold, as on grade.capital).
const poppins = Poppins({ variable: "--font-poppins", weight: ["500", "800"], subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "Chat with Grade",
  description: "A chat with Grade's AI assistant, the first step in applying to Grade.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#f3f5f1", colorScheme: "light" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${instrument.variable} ${bricolage.variable} ${newsreader.variable} ${poppins.variable} h-full`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
