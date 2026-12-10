import { ChatScreen } from "@/components/chat/ChatScreen";

export default async function ChatPage({ params }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  return <ChatScreen id={id} />;
}
