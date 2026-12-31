/**
 * Stage 4 conversation script: Social Presence Officer.
 *
 * Each step has:
 * - summary: static description for the system prompt (no variant details).
 * - goal: what we want to learn. Hidden from the candidate.
 * - opener(v): the Plan used by the reply that MOVES INTO this step (also used for the very first message).
 * - turn(n, v): optional Plan for the n-th candidate reply inside the step (default: probe, assistant speaks).
 * - minCandidateTurns: the model's advance flag is ignored before this many candidate replies.
 * - maxCandidateTurns: the server forces a move on after this many candidate replies.
 * - softTurns: after this many replies the note nudges the model to move on by itself.
 * - modelAdvance: the model may move on earlier by setting advance=true. Scripted steps ignore its flag.
 * - needsImage: the step cannot advance until the candidate has shared their post, the prompt text and its screenshot (see engine).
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
  /** With fewer than belowMin minutes on the timer, this step takes at most maxTurns replies. */
  late?: { belowMin: number; maxTurns: number };
  modelAdvance?: boolean;
  /** The model may not move on before this many candidate replies (default 1). */
  minCandidateTurns?: number;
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

/** One persona, one worry. Without a fixed worry the persona kept raising new ones and the role-play drifted. */
const personaDirective = (v: Variants) =>
  v.financePersona === "fd_uncle"
    ? `Persona: a traditional uncle who keeps all his money in FDs. Warm, a bit stubborn, texts short simple lines, maybe "beta". HIS ONE WORRY, for the whole role-play: "FD is safe, in the share market I can lose my money." No crypto.`
    : `Persona: Rohan, 24, who wants to put all his savings into F&O trading because of a Telegram tips group. Friendly, excited, texts short casual lines, maybe "bro". HIS ONE BELIEF, for the whole role-play: "these tips work, so F&O is quick money." The candidate must talk him OUT of it. No crypto.`;
const personaId = (v: Variants) => (v.financePersona === "fd_uncle" ? "uncle" : "rohan");
const PERSONA_RULES =
  "Stay on that one worry. Never bring in a new topic, a new scenario, invented numbers or a trick question. " +
  "FIRST work out what the candidate means, even if it is short, misspelt or in broken English ('in FD also it will fall' means FD money also loses value), and answer exactly that point in simple words. " +
  "If the point is correct, accept it plainly and soften. If it is partly right, accept that part and say simply what still worries you about it. If it is wrong or promises returns, stay unconvinced and say why in one line. " +
  "If you cannot tell what they mean, ask in a few words, e.g. 'meaning?'. One or two short lines.";

/** Chat turns inside a conversational step: what the reply is for. The style rules in the system prompt do the rest. */
const chatTurn = (aim: string): Plan => ({ directive: aim, speakers: A });

/** What the welcome says about Grade: short, as the user worded it. No returns or numbers. Never mention crypto in this chat. */
const ABOUT_GRADE = "Grade Capital is a fintech company that lets people invest in curated baskets.";
const SOCIAL_JOB = "The social team's job is to make finance feel simple and human.";
/** True, motivating facts about the role. The bot may use these and must not add to them. */
const ROLE_FACTS =
  "this person runs Grade's Instagram and other social channels; their posts are often the first thing people see of Grade; good posts can help someone understand their own money for the first time.";

export const STEPS: Step[] = [
  {
    id: "welcome",
    summary: "A real hello first, then get to know them a little, then tell them about Grade and the role like a friend would. No work task and no interview questions here.",
    goal: "Make the candidate feel welcome, relaxed and keen on the role. Nothing here is assessed.",
    opener: () => ({
      directive:
        "ONLY a greeting, the way a friendly person says hello on chat. Bubble 1: hi with their first name, welcome them, and say you are Grade Capital's AI teammate on the hiring side. Bubble 2: just 'How are you doing today?' or close to it. Nothing about the company, the role or what comes next: that is for later. Each bubble under 110 characters.",
      speakers: A,
    }),
    turn: (n) => ({
      directive:
        n === 1
          ? "Still just saying hello. Answer how they are in a few warm, ordinary words (if they asked how you are, answer). If they had a bad day, be kind about it first. Put them at ease in a few words: no trick questions, just be yourself. Do not claim it is 'just a chat', because later parts are assessed. Then one easy getting-to-know-you question anyone can answer: what they are up to these days, working or studying? Do NOT mention the role, Grade, social media skills or 'what got you interested' yet."
          : n === 2
            ? `Two bubbles with a clear bridge between them; never jump from their life straight to Grade. Bubble 1 is ONLY about them: react to what they told you like a curious, kind person, and end it with a short bridge to the next bubble (such as 'thanks for making time for this in between. Let me tell you a little about us.'). Grade's work and the role must not be described in bubble 1. Bubble 2: like you would tell a friend, one short line on what Grade is (${ABOUT_GRADE}) and what makes this role worth doing, picking ONE of these facts: ${ROLE_FACTS} ${SOCIAL_JOB} End bubble 2 with one light, easy question about them and social media as a person, not an interview question: for example which page or creator they enjoy following, or what they usually watch or save.`
            : `Stay on what they just told you: react to that exact detail, and ask ONE small curious question about it if there is something to ask. If they clearly have little to say, or their answer leaves nothing to be curious about, move on now if the note allows. Do not say it fits the role.`,
      speakers: A,
    }),
    followUpHints: [],
    minCandidateTurns: 3,
    softTurns: 4,
    maxCandidateTurns: 4,
    late: { belowMin: 19, maxTurns: 3 },
    modelAdvance: true,
  },
  {
    id: "ai_approach",
    summary: "Give a clear brief for one Instagram image post and ask how they would make it with AI tools: what it would show, which tools, and for what. Do not ask them to make it yet.",
    goal: "Learn THEIR idea for the post and which exact AI tools and steps they would use. It must all come from them.",
    opener: (v) => ({
      directive:
        `First bubble: a short, natural reaction to what they just said, not a repeat of it and no comment on whether it suits the role (if they asked something, answer it). Second bubble: ease into the work in a few words so it does not feel like a test starting (such as 'Let me show you the kind of thing we do here.'), then the brief, complete and easy to understand, as 'Let's say we need one Instagram post for Grade' (never 'So we need' or 'We need'): a single image, on "${v.postTopic}". Say the topic in plain words. Then one clear question: how would they make it using AI? Give no ideas, examples, visuals or opinions on the topic.`,
      speakers: A,
    }),
    turn: () =>
      chatTurn(
        "Work out what is still missing from THEIR answers and ask for just that, in one clear, complete question. In this order: (1) what the post would show or say, (2) which AI tools they would use and for which part, (3) how they would go from the first AI result to the final post. If they already covered one, skip it. If their answer was one or two words ('yes', 'ok', 'chatgpt'), take only that from it and ask the next missing thing more simply. Do not fill any gap yourself. If their plan is a video or reel, say once that this one is a single image.",
      ),
    followUpHints: [
      "What would the image show, and what would be written on it?",
      "Which AI tools would you use, and what would each one do?",
      "Once AI gives you a first version, what would you do next?",
    ],
    softTurns: 3,
    maxCandidateTurns: 4,
    late: { belowMin: 17, maxTurns: 2 },
    modelAdvance: true,
  },
  {
    id: "ai_challenge",
    summary:
      "Ask how they would deal with one real, well-known weakness of a tool THEY named, for this post. One at a time, clear and friendly. If they name a tool you do not know, web-search it first.",
    goal: "See how they check and improve AI output (quality, correct finance facts, brand look, originality), and how well they know their tools.",
    opener: () => ({
      directive:
        "Pick ONE tool they named (if they named none, say 'AI tools') and state one well-known weakness of it in plain words, tied to this post. Then ask one clear question: how would they handle that? Do not suggest the fix, and do not offer two options to choose from.",
      speakers: A,
    }),
    turn: () =>
      chatTurn(
        "Respond to the actual point they made. If they gave a real method, accept it in a few words and ask about ONE different weakness. If they only said yes, ok or something general, ask the same thing in a simpler and more concrete way. Never answer it for them.",
      ),
    followUpHints: [
      "AI writing tools can get finance numbers wrong: how would they check?",
      "AI images often have wrong spellings or look generic: what would they do?",
      "AI captions can sound the same as everyone else's: how would they make it sound like Grade?",
      "Keeping the same brand look across posts.",
    ],
    maxCandidateTurns: 3,
    softTurns: 2,
    late: { belowMin: 16, maxTurns: 1 },
    modelAdvance: true,
  },
  {
    id: "make_post",
    summary: "Okay, enough theory: ask them to actually make the post in their own AI tool, outside this chat. They upload the image here, then share the prompt they used, as text and as a screenshot. Wait for both.",
    goal: "Get a real post image made by them, the exact prompt behind it, and the thinking behind both.",
    opener: (v) => ({
      directive: `Move on simply ('okay, let's make it now'). Bubble 1: a few motivating words (this is the fun part, their own idea becomes a real post), then ask them to make that post (on ${v.postTopic}) in any AI tool they like, outside this chat: ONE image, square or 4:5, with their name or Instagram handle on it. Bubble 2: when it is ready, upload it in the box below. After that you will ask for the prompt they used, as text and a screenshot, so they should keep it open. The timer at the top keeps running. Each bubble under 220 characters. No question, name no tools yourself, and no ideas from you for the post.`,
      speakers: A,
    }),
    followUpHints: [],
    maxCandidateTurns: 2,
    needsImage: true,
    modelAdvance: true,
  },
  {
    id: "finance",
    summary: "A short role-play with a clear set-up: you speak as another person (a careful uncle or a young trader) with ONE money worry, and the candidate answers it.",
    goal: "See how they explain a real finance idea to an ordinary person, simply, correctly and without hype.",
    opener: (v) => ({
      directive:
        `First bubble (assistant): thank them in a few words for the work they put into the post (their effort, not its quality), then set up the role-play clearly: ` +
        (v.financePersona === "fd_uncle"
          ? "'Now a short role-play. I'll be your uncle, who keeps all his money in FDs. Explain to him, in simple words, why he could also think about investing.'"
          : "'Now a short role-play. I'll be your friend Rohan, 24, who wants to put all his savings into F&O. Try to talk him out of it, in simple words.'") +
        ` Use your own words but keep who, what he thinks and what the candidate should do. Second bubble (${personaId(v)}): the persona says his one worry, simply. ${personaDirective(v)}`,
      speakers: ["assistant", personaId(v)],
    }),
    turn: (_n, v) => ({
      directive: `Reply AS the persona to what the candidate just said. ${personaDirective(v)} ${PERSONA_RULES}`,
      speakers: [personaId(v)],
    }),
    followUpHints: [],
    maxCandidateTurns: 3,
    late: { belowMin: 4, maxTurns: 2 },
  },
  {
    id: "objections",
    summary: "Three people comment on the candidate's own post, one at a time. You introduce each one clearly, then a last question from you.",
    goal: "See how they handle feedback from compliance, the founder and a follower: agree, push back or empathise, with sound judgement.",
    opener: (v) => ({
      directive:
        `First bubble (assistant): say the role-play is over in a few words (no verdict on how they did). Then what happens now: three people will comment on their post, one by one, and they reply to each as they would at work. First is Compliance, who check that posts follow the rules. Under 220 characters in all. Second bubble (compliance): Compliance comments on the candidate's OWN post. Quote the exact words or element from it, say in simple words what the problem is, and ask for one change. At most 2 short sentences. ` +
        (v.objectionVariant === "A"
          ? "Compliance is RIGHT: pick a line or element that implies returns or a guarantee, or lacks a risk caveat."
          : "Compliance is OVER-CAUTIOUS: object to something in the post that is actually harmless."),
      speakers: ["assistant", "compliance"],
    }),
    turn: (n, v) => {
      if (n === 1)
        return {
          directive:
            "First bubble (assistant): a few words that take in their reply to Compliance (no verdict), then introduce the next person: the Founder has also seen the post. Second bubble (founder): the Founder comments on the candidate's own post, quoting the exact part and asking for ONE clear change, in simple words. At most 2 short sentences. " +
            (v.objectionVariant === "A"
              ? 'The founder is WRONG: wants hype such as "don\'t miss out" or "best time to invest" added.'
              : "The founder is RIGHT: for example the main message is hard to spot or the headline is weak."),
          speakers: ["assistant", "founder"],
        };
      if (n === 2)
        return {
          directive: `First bubble (assistant): a few words that take in their reply to the Founder (no verdict), then introduce the last person: now the post is live, and a follower has left a comment under it; what they write next is their public reply. Second bubble (follower): a simple, emotional comment: "I lost money because of posts like this." You may add one short line linked to the post. At most 2 short sentences.`,
          speakers: ["assistant", "follower"],
        };
      if (n === 3)
        return {
          directive:
            "You (normal voice): say that was the last comment (no verdict on their reply). Then one last situation, in plain words: say we tried two versions of their post, one with a calm headline and one with a bolder headline, and the bolder one got 3 times more saves. One clear question: which one would they use, and why?",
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
        "Thank them by first name for the time and effort they put in, with one short, warm, motivating line about the work itself: clear, honest posts can really help people with their money. No verdict on their answers, no 'that's a call most people wouldn't make', no hint about the result. Then ask if there is anything they want to ask the team.",
      speakers: A,
    }),
    turn: () => ({
      directive:
        "Answer their question briefly without inventing facts (say the team will cover it on the next call). If they have no (more) questions, or this is the last allowed turn, say the team will read this chat and reply by email, wish them well in one warm line that you would say to any candidate, strong or weak, such as 'It was good talking to you, all the best!' (no advice, no 'keep learning' or 'everyone starts somewhere', nothing about their level or the result), and end (end=true, no question). Otherwise answer and ask if there is anything else.",
      speakers: A,
    }),
    followUpHints: [],
    maxCandidateTurns: 2,
    final: true,
  },
];
