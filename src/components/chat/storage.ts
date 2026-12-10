/** The candidate's chat id, kept in this browser so they can come back to an unfinished chat. */
const KEY = "grade-chat-id";

export function savedChatId(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveChatId(id: string) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode: resuming just won't be offered */
  }
}
