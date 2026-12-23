import { redirect } from "next/navigation";

// Candidates is the Stage 2 board, served through the /s2 proxy (it checks the HR session itself).
export default function CandidatesPage() {
  redirect("/s2/");
}
