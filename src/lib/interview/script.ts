/**
 * The fixed interview script. Our code owns the order of topics and when each one ends;
 * the AI only writes the messages. Every candidate gets the same core questions.
 *
 * Design (2026-12-10, revised 2026-12-17): a warm recruiter chat built around three set questions
 * chosen by the hiring team (finance, AI, objection handling). Each is asked warmly, then probed with
 * up to three short follow-ups that test how deep the candidate's knowledge really goes.
 * Topic keys are stored with every message. "growth", "learning" and the ownership question were
 * retired on 2026-12-10; old rows (demo data only) still show their raw key in the transcript.
 */

export type TopicKey = "warmup" | "finance" | "ai" | "objection" | "wrapup" | "growth" | "learning";

export type Topic = {
  key: TopicKey;
  /** Short name for HR screens. Never shown to candidates. */
  title: string;
  /**
   * Most candidate replies in this topic before the server moves on: the answer to the main
   * question plus the follow-ups.
   */
  maxReplies: number;
  /** What we want to learn, in plain words. */
  goal: string;
  /** The main question (the interviewer puts it in its own words and adapts it to what it already knows). */
  opener: string;
  /** When the first answer is already enough to move on. */
  enoughWhen: string;
  /**
   * Follow-ups: for the scored topics, the angles worth probing to test real knowledge. The interviewer
   * picks the ones the answer left untested, one per message, built on what the candidate actually said.
   */
  followUps: string[];
  /**
   * For a topic that opens with a yes/no check before its real question: what to do right after the
   * first answer. Replaces the "move on by default" instruction for that one turn, and the running-long
   * rule doesn't skip the real question.
   */
  afterFirstAnswer?: string;
  /**
   * A question this topic must end with, asked once after the probing and before moving on
   * (skipped when the topic was cut short, e.g. a "no" to finance or a long-running chat).
   */
  beforeLeaving?: string;
};

export const TOPICS: readonly Topic[] = [
  {
    key: "warmup",
    title: "Background",
    maxReplies: 2,
    goal: "Get a short intro: who they are and what they're working on in their current role, especially the marketing side. It makes the chat feel personal. Nothing here is scored.",
    opener: "To kick things off, tell me a little about yourself and what you're working on at your company right now, especially anything on the marketing side.",
    enoughWhen: "They've said who they are and roughly what they do at work. A couple of lines is enough.",
    followUps: ["Only if they gave no hint of their actual work: \"Nice! What does a typical week look like for you there?\""],
  },
  {
    key: "finance",
    title: "Finance",
    // The gate answer, the uncle message, up to three probing follow-ups, the sources question (two steps at most),
    // and the YouTube feed screenshot when YouTube is one of their sources.
    maxReplies: 8,
    goal:
      "First a light check: have they worked in finance, or are they into investing and markets? If no, that's completely fine: say so warmly and move on to the next topic straight away. If yes, give them the uncle challenge and see whether they can explain, in plain words a real uncle would accept, why an FD loses value (inflation, and tax on the interest) without scaring him or promising returns. Then probe how much they really understand: is the message built on real knowledge, or on phrases they've heard? Last, find out where finance lives in their life: a page where they post about money or markets, or else where they get their financial news and data from.",
    opener: "Since Grade is all about investing, I have to ask: have you worked in finance, or are you into investing and markets yourself?",
    enoughWhen:
      "They said no to finance (move on at once), or they've written their message to the uncle and you've probed it enough to see whether they truly understand inflation, real returns and tax, or clearly don't, and they've answered the sources question.",
    followUps: [
      "If they said yes, the challenge (ask it warmly, like a friendly little challenge): \"Okay, try this one. Your uncle says his FD is 'totally safe'. Convince him it's quietly losing money, in one WhatsApp message. Write it the way you'd actually text him!\"",
      "Probe a number or claim they used: \"Where does that 6% come from?\" or \"Why does inflation eat into it, exactly?\"",
      "Probe real returns and tax: \"Say his FD pays 7% and he's in the 30% bracket. What's he really earning?\"",
      "Uncle pushes back: \"Uncle replies 'but stocks can crash, FD can't'. What do you say?\" (watch that they don't promise returns)",
      "If they suggested an alternative: \"Why that over, say, a debt fund or gold?\" or \"What's the risk in it?\"",
      "If the message missed the point or was a single line: \"Ha, I think uncle needs a little more convincing! What would you add?\"",
    ],
    beforeLeaving:
      "Ask once, as the last question of this topic, one question per message. First: \"Do you post about money or markets anywhere, like Instagram or LinkedIn? Drop the link!\" (word it naturally, keep the word \"link\"). If they share a page, react in a few words and move on. If they don't post anywhere, ask next: \"No worries! Where do you get your market news from?\" Once they name their sources (apps, newsletters, YouTube channels, websites), react in a few words and move on. If YouTube is one of their sources (\"YouTube\", \"yt\", a YouTuber's name), ask once before moving on: \"Could you share a screenshot of your YouTube home feed? Tap Add screenshot below.\" Keep the word \"screenshot\". When they've sent it, or said they can't, react in a few words and move on; never ask twice. Skip whichever part they already told you earlier in the chat.",
    afterFirstAnswer:
      "If they said yes (they've worked in finance, invest, or follow markets, even a little), stay on this topic: react in a few warm words and give them the uncle challenge now, warmly. No marker. If they said no or not really, say something warm like \"No worries at all!\" and ask the next topic's main question, with the next-topic marker. If their message already was their message to the uncle, stay on this topic and probe it with one follow-up built on what they wrote (no marker), as with any other uncle message.",
  },
  {
    key: "ai",
    title: "AI-native",
    // The plan, up to two probes, and the link.
    maxReplies: 4,
    goal:
      "See whether AI is a real part of how they make things: which tools, what steps, how they'd actually get it done tonight. Probe whether they have really done this or are describing it in general terms. A link to something similar they've made is a strong bonus.",
    opener: "Okay, switching to AI. If I asked you to make a 30-second ad for an investing company, let's say Groww, by tonight, with zero budget and no camera, how would you do it?",
    enoughWhen:
      "You can tell whether they have hands-on experience: which tools for which step, what goes wrong and how they fix it. Then ask for a link once, unless they already shared one.",
    followUps: [
      "If they named no tools or stayed general (\"I'd use AI\"): \"Which tool would you use for the voice, and which for the visuals?\"",
      "Probe a tool they named: \"What would you actually type into it?\" or \"What usually goes wrong with it, and how do you fix that?\"",
      "Probe the craft: \"What happens in the first 3 seconds?\" or \"How do you make it not look AI-made?\"",
      "Probe the finance angle: \"Anything you'd avoid saying in an ad for an investing app?\" (good answers: no promised returns, a risk line)",
      "\"Got a link to something you've made like that?\" (skip it if they already shared one or said they haven't made anything like it)",
    ],
  },
  {
    key: "objection",
    title: "Objection handling",
    maxReplies: 4,
    goal:
      "See how they read people and handle a public objection: do they understand why people trust property and gold, and can they answer someone famous without sounding defensive or salesy? Creative, unconventional responses are welcome. Probe the reasoning behind their response, not just the response.",
    opener:
      "Last big one! Say a big celebrity says: \"Traditional investment is better, like property and gold. Don't switch to stocks, all these are just marketing gimmicks.\" How would you tackle this?",
    enoughWhen: "They've said how they'd respond and you've tested the reasoning behind it: why people trust property and gold, and how their response would land.",
    followUps: [
      "If the answer is a single vague line: \"Ha, fair! What would you actually say or post?\"",
      "Probe their read of people: \"Why do you think so many people trust property and gold more?\"",
      "Probe a point they'd make: \"Is the celebrity wrong about property, though?\" or \"What would you show as proof?\"",
      "Probe the reaction: \"His fans pile into the comments calling it a scam. What now?\"",
    ],
  },
  {
    key: "wrapup",
    title: "Proof of work & wrap-up",
    maxReplies: 2,
    goal:
      "Ask for proof of work before saying goodbye: links to campaigns they ran, content, SEO or GEO results, videos, anything they've made. Sharing nothing is fine. If they ask about Grade, answer from the facts about Grade. Then close warmly.",
    opener:
      "Last thing before I let you go: do you have any proof of work you'd like the team to see? Links to campaigns, content, SEO or GEO results, anything you've made. Questions about Grade are welcome too.",
    enoughWhen:
      "They've shared their proof of work or said they have none, and any question about Grade is answered. Then close. If they already shared links earlier in the chat, acknowledge those and ask only whether there's anything else.",
    followUps: [],
  },
] as const;

/** Hard cap on candidate messages in one chat, including off-topic ones. The chat closes when it's reached. */
export const MAX_CANDIDATE_MESSAGES = 30;

/** After this long, the interviewer stops asking follow-ups and moves on after every answer. */
export const HURRY_AFTER_MS = 15 * 60_000;

export const NEXT_MARKER = "[[NEXT]]";
export const END_MARKER = "[[END]]";
/** The candidate's last message didn't engage with the current question (small talk, trivia, gibberish...). */
export const ASIDE_MARKER = "[[ASIDE]]";
/** The candidate confirmed they want to stop the chat now. */
export const STOP_MARKER = "[[STOP]]";

/** Off-topic messages per topic that don't use up that topic's reply limit. */
export const FREE_ASIDES_PER_TOPIC = 2;

export function topicAt(index: number): Topic | null {
  return TOPICS[index] ?? null;
}

export const LAST_TOPIC_INDEX = TOPICS.length - 1;
