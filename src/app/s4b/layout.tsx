import { Instrument_Sans, Newsreader } from "next/font/google";
import "@/components/stage4b/s4b.css";

// Fonts of the Stage 2 hiring dashboard, loaded for the /s4b pages only.
const newsreader = Newsreader({ variable: "--font-newsreader", weight: ["400", "500", "600"], subsets: ["latin"], display: "swap" });
const instrument = Instrument_Sans({ variable: "--font-instrument-b", weight: ["400", "500", "600"], subsets: ["latin"], display: "swap" });

export default function Layout({ children }: { children: React.ReactNode }) {
  return <div className={`s4b ${newsreader.variable} ${instrument.variable}`}>{children}</div>;
}
