import type { Metadata } from "next";
import { StartScreen } from "@/components/stage4/StartScreen";

export const metadata: Metadata = { title: "Chat with Grade's hiring team" };

export default function Page() {
  return <StartScreen />;
}
