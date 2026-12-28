/**
 * Stage 4 conversation script: Social Presence Officer.
 *
 * Each step has:
 * - summary: static description for the system prompt (no variant details).
 * - goal: what we want to learn. Hidden from the candidate.
 * - opener(v): the Plan used by the reply that MOVES INTO this step (also used for the very first message).
 * - turn(n, v): optional Plan for the n-th candidate reply inside the step (default: probe, assistant speaks).
 * - minCandidateTurns: the model's advance flag is ignored before this many candidate replies.
 * - smallTalk: plain chatting; the per-turn opinion / push-back MOVE is left out of the note.
 * - maxCandidateTurns: the server forces a move on after this many candidate replies.
 * - softTurns: after this many replies the note nudges the model to move on by itself.
 * - modelAdvance: the model may move on earlier by setting advance=true. Scripted steps ignore its flag.
 * - needsImage: the step cannot advance until the candidate has uploaded an image (see engine).
 * - final: the last step; the chat ends when the model says end or maxCandidateTurns is reached.
 * A Plan is a hidden directive plus the speaker of each bubble, in order. The server enforces the speakers.
 */
import { randomInt } from "node:crypto";

export type Variants = { postTopic: string; financePersona: "fd_uncle" | "fno_nephew"; objectionVariant: "A" | "B" };
export type Plan = { directive: string; speakers: string[] };

export type Step = {
  id: string;
  summary: string;
  goal: string;
  opener: (v: Variants) => Plan;
  turn?: (n: number, v: Variants) => Plan | undefined;
  followUpHints: string[];
  maxCandidateTurns: number;
  /** After this many candidate replies the note nudges the model to move on (it still may stay up to maxCandidateTurns). */
  softTurns?: number;
  modelAdvance?: boolean;
  /** The model may not move on before this many candidate replies (default 1). */
  minCandidateTurns?: number;
  smallTalk?: boolean;
  needsImage?: boolean;
  final?: boolean;
};

export const POST_TOPICS = [
  "why money sitting in a savings account loses value to inflation",
  "why starting to invest early beats investing more later (compounding)",
  "why you need an emergency fund before you invest",
  "why putting all your money in one place is risky",
];

export function pickVariants(): Variants {
  return {
    postTopic: POST_TOPICS[randomInt(POST_TOPICS.length)],
    financePersona: randomInt(2) === 0 ? "fd_uncle" : "fno_nephew",
    objectionVariant: randomInt(2) === 0 ? "A" : "B",
  };
}

const A = ["assistant"];

const personaDirective = (v: Variants) =>
  v.financePersona === "fd_uncle"
    ? `Persona: a traditional uncle who believes "FD is safe, the stock market is gambling". Warm, stubborn, a bit dramatic, texts like an uncle on the family WhatsApp group (short lines, maybe "beta"). No crypto.`
    : `Persona: Rohan, 24, about to put all his savings into F&O trading because of a Telegram tips group. Excited, a little defensive, texts like a 24-year-old (short, casual, maybe "bro"). The candidate must talk him OUT of it. No crypto.`;
const personaId = (v: Variants) => (v.financePersona === "fd_uncle" ? "uncle" : "rohan");
const SOFTEN =
  "He softens ONLY if the candidate uses real, correct finance reasoning (inflation vs FD returns after tax, risk vs volatility, diversification, SIPs, an emergency fund, only risk what you can afford to lose, F&O loss statistics). Hype, promises of returns or wrong facts make him dig in. One or two short lines in his voice, reacting to the exact thing they said, usually with one counter-point or worry of his own.";

/** Chat turns inside a conversational step: what the reply is for. The style rules in the system prompt do the rest. */
const chatTurn = (aim: string): Plan => ({
  directive: `${aim} Use this turn's MOVE. Keep any question short and single.`,
  speakers: A,
});

/** What the welcome says about Grade: short, as the user worded it. No returns or numbers. Never mention crypto in this chat. */
const ABOUT_GRADE = "Grade Capital is a fintech company that lets people invest in curated baskets.";
const SOCIAL_JOB = "The social team's job is to make finance feel simple and human.";

export const STEPS: Step[] = [
  {
    id: "welcome",
    summary: "Say hi, introduce yourself and Grade Capital in a line, and just chat for a few messages: their day, them, whatever they bring up. No work task here.",
    goal: "Make the candidate comfortable, like the start of a normal chat between two people. Nothing here is assessed.",
    opener: () => ({
      directive:
        `Bubble 1: a warm hi with their first name, that you are Grade Capital's AI teammate on the hiring side, and in one short sentence what Grade is: ${ABOUT_GRADE} ` +
        "Bubble 2: only a short, easy 'how's your day going?' in your own words. Nothing else: no plan of the chat, no 'ready?', no quiz, no question about content, their job or CV. Each bubble stays under 150 characters.",
      speakers: A,
    }),
    turn: (n) => ({
      directive:
        n === 1
          ? "SMALL TALK, no task. Reply to what they said about their day the way a friend would. If they asked how you are, answer that first. If they gave you something real, stay on it. If it was flat ('cool', 'good', 'ok'), do not comment on the word: offer a light line about something everyday (the day of the week, the weather, the year ending, food) and one tiny easy question about their day or them. Do not mention the post, Instagram, content, AI tools, the role or their work yet. One or two short bubbles."
          : `STILL SMALL TALK, no task. Follow the thread they gave you. If it has run dry, drift gently towards their world: what keeps them busy these days, or what they are into. You may mention in passing that ${SOCIAL_JOB.toLowerCase()} Do not ask about AI tools, their process or their CV, and do not bring up any post to make. End on a comment or on one tiny question, whichever is more natural.`,
      speakers: A,
    }),
    followUpHints: [],
    minCandidateTurns: 3,
    softTurns: 3,
    maxCandidateTurns: 4,
    modelAdvance: true,
    smallTalk: true,
  },
  {
    id: "ai_approach",
    summary: "Drop a brief for one Instagram image post, like a colleague dropping a task in chat, and chat about how they would go about it and which AI tools they would use. Do not ask them to make it yet.",
    goal: "Learn how they would approach an Instagram post with AI tools and which exact tools and steps they use.",
    opener: (v) => ({
      directive:
        `First bubble: respond to what they just said, as part of the chat you are already having (if they asked something, answer it). Second bubble: slide into the brief as something that just came to mind, linked to the chat if a link is natural, and never announced as a task or a new topic. Put it as a casual hypothetical, using 'let's say we need one Insta post for Grade…' (never 'So we need' or 'We need'; a couple of words may come before it): a single static image (not a reel or video), on "${v.postTopic}". Say it in your own casual words, not as a quoted title. Do NOT ask them to make it yet. End with one short, relaxed question on how they'd go about it, in your own words.`,
      speakers: A,
    }),
    turn: () =>
      chatTurn(
        "Respond to their plan like a fellow content person would. If they have not named specific tools yet, make it easy to say WITHOUT naming any tool yourself (e.g. 'what's the first thing you'd open?' or 'text first or visual first?'), so the tools are their own. If their plan does not fit the brief (a video, reel or voiceover when the brief is one static image), mention it casually in passing and roll with it.",
      ),
    followUpHints: [
      "If they have not named tools, get them casually with an easy question, but never name a tool before they do.",
      "If they planned a video or voiceover, mention lightly that this one is a single image.",
    ],
    softTurns: 2,
    maxCandidateTurns: 3,
    modelAdvance: true,
  },
  {
    id: "ai_challenge",
    summary:
      "Friendly banter about the tools THEY named: one playful challenge at a time, like two people who use these tools arguing over chai. Never a cross-examination. If they name a tool you do not know, web-search it first.",
    goal: "See how they defend their tool choices on quality, authenticity and brand safety, and how fluent they really are with AI tools.",
    opener: () => ({
      directive:
        "Pick ONE tool or step they named that still matters for this single-image post and push back on it as banter, from your own experience: a hot take or a mild disagreement (e.g. 'hot take: ChatGPT hooks all sound like a bank ad to me, no?'). One challenge only. You may end on the take itself instead of a question. If they planned a video or voiceover for this static image post and nobody said so yet, mention it lightly in passing, and then challenge a tool that would still be used, not the video or voice one.",
      speakers: A,
    }),
    turn: () =>
      chatTurn(
        "Banter back like a peer. If their point lands, concede it honestly and maybe add a tip of your own. If it does not, push once more from a different angle (quality, looking generic, wrong finance facts, brand consistency, copyright). One challenge per reply.",
      ),
    followUpHints: [
      "AI voices (ElevenLabs, Canva voice) still sound obviously AI.",
      "Midjourney, DALL-E or Ideogram images mangle text and look generic or stock.",
      "ChatGPT or Claude copy can sound templated and get finance numbers wrong.",
      "Canva templates look like everyone else's.",
      "Video tools look samey and off-brand.",
      "Brand consistency across posts, copyright of AI images.",
    ],
    maxCandidateTurns: 3,
    softTurns: 2,
    modelAdvance: true,
  },
  {
    id: "make_post",
    summary: "Okay, enough theory: ask them to actually make the post, either right here in the post studio (the easy default) or with their own tools and upload it. Wait for the image.",
    goal: "Get a real post image from them (built in the studio or uploaded) and learn the thinking behind it.",
    opener: (v) => ({
      directive: `Move on naturally, like 'okay enough theory, wanna actually make it?'. Ask them to make that post (on ${v.postTopic}): ONE image, square or 4:5, with their name or Instagram handle on it. Easiest is right here in the studio below this chat: they describe the post and you draft it, and they can ask for up to 2 changes. Say plainly it will be a basic design, not polished, since it's about how they brief it. Or, if they prefer their own tools, they can upload their own within 10 minutes. Two short bubbles, no question needed.`,
      speakers: A,
    }),
    followUpHints: [],
    maxCandidateTurns: 2,
    needsImage: true,
    modelAdvance: true,
  },
  {
    id: "finance",
    summary: "A quick role-play: you speak as another person (a skeptical uncle or a young trader) and the candidate must handle them.",
    goal: "See how they explain real finance concepts to a skeptical person, correctly and without hype.",
    opener: (v) => ({
      directive: `First bubble (assistant): one casual line setting up a quick role-play, like a game (e.g. 'quick game: I'm your ${v.financePersona === "fd_uncle" ? "uncle for a minute" : "friend Rohan for a minute"}, talk me out of it / convince me'). Second bubble (${personaId(v)}): the persona's opening line. ${personaDirective(v)} ${SOFTEN}`,
      speakers: ["assistant", personaId(v)],
    }),
    turn: (_n, v) => ({
      directive: `Reply AS the persona, reacting to what the candidate just said. ${personaDirective(v)} ${SOFTEN}`,
      speakers: [personaId(v)],
    }),
    followUpHints: [],
    maxCandidateTurns: 3,
  },
  {
    id: "objections",
    summary: "Three people react to the candidate's own uploaded post, one at a time, then a twist from you.",
    goal: "See how they handle feedback from compliance, the founder and a follower: agree, push back or empathise, with sound judgement.",
    opener: (v) => ({
      directive:
        `First bubble (assistant): close the role-play in one light line with no verdict on how they did (e.g. 'okay, uncle's gone quiet'), and say their post is doing the rounds in the team. Second bubble (compliance): the Compliance team reacts to the candidate's OWN uploaded post, referring to its real content, in a short work-chat message (at most 2 sentences) that names the exact element AND what it wants changed. ` +
        (v.objectionVariant === "A"
          ? "Compliance is RIGHT: point to a specific line or element that implies returns or guarantees or lacks a risk caveat."
          : "Compliance is OVER-CAUTIOUS: object to something in the post that is actually harmless."),
      speakers: ["assistant", "compliance"],
    }),
    turn: (n, v) => {
      if (n === 1)
        return {
          directive:
            "The Founder reacts to the candidate's own post, referring to its real content, in ONE short, direct founder-style bubble (at most 2 sentences) that says exactly what they want changed. " +
            (v.objectionVariant === "A"
              ? 'The founder is WRONG: wants "don\'t miss out" or "best time to invest" hype.'
              : "The founder is RIGHT: for example the hook is buried or the headline is weak."),
          speakers: ["founder"],
        };
      if (n === 2)
        return {
          directive: `An Instagram follower comments, emotionally, like a real comment: "I lost money because of posts like this." Refer to the post's real content. One bubble, at most 2 sentences.`,
          speakers: ["follower"],
        };
      if (n === 3)
        return {
          directive:
            'You (normal voice) share a twist casually: "btw we tested two versions: the bolder hook got 3x the saves and no complaints". Do not comment on how they answered the follower. Then one short question: what would they do with that?',
          speakers: A,
        };
      return undefined;
    },
    followUpHints: ["Do not tell the candidate who is right. They choose to agree, push back or empathise."],
    maxCandidateTurns: 4,
  },
  {
    id: "close",
    summary: "Thank them, ask if they want to ask the team anything, answer briefly without inventing facts, then end.",
    goal: "Close warmly.",
    opener: () => ({
      directive:
        "One light, neutral line to wrap up (no verdict on their answer, no 'that's a call most people wouldn't make'). Thank them by first name, keep it light, and ask if there is anything they want to ask the team.",
      speakers: A,
    }),
    turn: () => ({
      directive:
        "Answer their question briefly without inventing facts (say the team will cover it on the next call). If they have no (more) questions, or this is the last allowed turn, say the team will read this chat and reply by email, wish them well, and end (end=true, no question). Otherwise answer and ask if there is anything else.",
      speakers: A,
    }),
    followUpHints: [],
    maxCandidateTurns: 2,
    final: true,
  },
];
