import type { Metadata } from "next";
import { ChatRoom } from "@/components/stage4/ChatRoom";

export const metadata: Metadata = { title: "Grade Capital" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ChatRoom id={id} />;
}
