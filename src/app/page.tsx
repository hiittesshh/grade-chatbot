import { redirect } from "next/navigation";

// The home page opens the Stage 4 chat (new look). The Stage 1 chat is retired from here; its /chat/[id] links still work.
export default function Home() {
  redirect("/s4b");
}
