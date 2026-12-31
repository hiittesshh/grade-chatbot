import type { Message } from "./store";
import { STUDIO_TAG } from "./studio-shared";

/** What a picture sent in the make_post step is: the post itself, or the screenshot of the prompt behind it. */
export type ImageKind = "post" | "prompt";

export const POST_STEP = "make_post";
/** Image prompts can be long, so this step takes longer messages than the rest of the chat. */
export const MAX_PROMPT_CHARS = 6000;
/** Typed in the normal message box instead of the card: this long is read as the prompt, shorter is just chat. */
const TYPED_PROMPT_MIN = 40;
const TYPED_PROMPT_MIN_AFTER_SHOT = 15;

export type PostState = {
  /** The latest version of the post. */
  post: Message | null;
  promptShot: Message | null;
  promptText: string;
  /** Post, prompt text and prompt screenshot are all in. */
  done: boolean;
};

type Part = Pick<Message, "role" | "text" | "imagePath" | "imageKind" | "stepId">;

/** Chats from before pictures were labelled only ever carried the post. */
export const isPost = (m: Part) => m.role === "candidate" && !!m.imagePath && (m.imageKind === "post" || (m.imageKind === null && (m.stepId === null || m.stepId === POST_STEP)));
export const isPromptShot = (m: Part) => m.role === "candidate" && !!m.imagePath && m.imageKind === "prompt";

export function postState(messages: Message[]): PostState {
  let post: Message | null = null;
  let promptShot: Message | null = null;
  const parts: string[] = [];
  let done = false;
  for (const m of messages) {
    if (m.role !== "candidate") continue;
    const text = m.text.trim();
    const add = (min: number) => {
      if (!done && text.length >= min && !text.startsWith(STUDIO_TAG)) parts.push(text);
    };
    if (isPost(m)) {
      post = m;
      add(TYPED_PROMPT_MIN);
    } else if (isPromptShot(m)) {
      promptShot = m;
      add(1);
    } else if (m.stepId === POST_STEP && post) add(promptShot ? TYPED_PROMPT_MIN_AFTER_SHOT : TYPED_PROMPT_MIN);
    done ||= !!post && !!promptShot && parts.length > 0;
  }
  return { post, promptShot, promptText: parts.join("\n\n"), done };
}

/** A picture sent without saying what it is (the normal attach button): first the post, then the screenshot. */
export const guessKind = (s: PostState): ImageKind => (s.post ? "prompt" : "post");
