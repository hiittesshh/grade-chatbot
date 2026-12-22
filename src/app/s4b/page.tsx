import type { Metadata } from "next";
import { StartScreenB } from "@/components/stage4b/StartScreenB";

export const metadata: Metadata = { title: "Chat with Grade's hiring team" };

export default function Page() {
  return <StartScreenB />;
}
