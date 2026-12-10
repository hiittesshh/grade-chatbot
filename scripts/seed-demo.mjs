// Demo data for the HR dashboard.
//   node scripts/seed-demo.mjs               add (or refresh) the demo candidates
//   node scripts/seed-demo.mjs --wipe-demo   delete them again
// Demo rows all have an email ending in @example.com, so they are easy to find and remove.
// Writes straight to SQLite: DB_FILE, or data/grade.db. Keep SCHEMA in step with src/lib/db.ts.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  linkedin TEXT NOT NULL DEFAULT '',
  experience TEXT NOT NULL,
  can_join_immediately INTEGER NOT NULL,
  consent_at TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  -- interview progress
  topic_index INTEGER NOT NULL DEFAULT 0,
  replies_in_topic INTEGER NOT NULL DEFAULT 0,
  candidate_messages INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  ended_at TEXT,
  ended_reason TEXT,
  switch_count INTEGER NOT NULL DEFAULT 0,
  paste_attempts INTEGER NOT NULL DEFAULT 0,
  asides_in_topic INTEGER NOT NULL DEFAULT 0,
  asides_in_row INTEGER NOT NULL DEFAULT 0,
  aside_count INTEGER NOT NULL DEFAULT 0,
  page_ids TEXT NOT NULL DEFAULT '[]',
  ai_provider TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  topic TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (candidate_id, seq)
);

CREATE TABLE IF NOT EXISTS switch_events (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  ms INTEGER,
  counted INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS evaluations (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  result TEXT,
  error TEXT,
  provider TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hr_scores (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  reviewer TEXT NOT NULL,
  reasoning INTEGER NOT NULL,
  ai INTEGER NOT NULL,
  growth INTEGER NOT NULL,
  finance INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, reviewer)
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_candidate ON messages(candidate_id, seq);
CREATE INDEX IF NOT EXISTS idx_switch_candidate ON switch_events(candidate_id, at);
`;

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), "data"));
const file = process.env.DB_FILE || path.join(DATA_DIR, "grade.db");
if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec(SCHEMA);
if (!db.prepare("PRAGMA table_info(candidates)").all().some((r) => r.name === "linkedin")) {
  db.exec("ALTER TABLE candidates ADD COLUMN linkedin TEXT NOT NULL DEFAULT ''");
}

function wipeDemo() {
  const r = db.prepare("DELETE FROM candidates WHERE email LIKE '%@example.com'").run();
  return Number(r.changes);
}

if (process.argv.includes("--wipe-demo")) {
  console.log(`Deleted ${wipeDemo()} demo candidate(s) from ${file}`);
  process.exit(0);
}
wipeDemo();

// ---------- Helpers ----------

const A = (topic, text) => ({ role: "assistant", topic, text });
const C = (topic, text) => ({ role: "candidate", topic, text });
const N = (topic, text) => ({ role: "notice", topic, text });

const iso = (ms) => new Date(ms).toISOString();
const DAY = 86_400_000;

/** Lays messages out in time, 20 to 70 seconds apart. Returns rows plus start and end times. */
function timeline(startMs, steps) {
  let t = startMs;
  const rows = steps.map((s, i) => {
    t += 20_000 + ((i * 7919) % 50) * 1000;
    return { ...s, at: t };
  });
  return { rows, startedAt: startMs, endedAt: t + 5000 };
}

const q = (rationale, evidence, score, confidence = "medium") => ({ score, evidence, rationale, confidence });

const insertCandidate = db.prepare(
  `INSERT INTO candidates (id, ref, created_at, updated_at, status, full_name, email, phone, linkedin, experience, can_join_immediately, consent_at, user_agent,
     topic_index, replies_in_topic, candidate_messages, started_at, ended_at, ended_reason, switch_count, paste_attempts, page_ids, ai_provider)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'Demo data', ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'demo')`,
);
const insertMessage = db.prepare("INSERT INTO messages (id, candidate_id, seq, role, text, topic, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
const insertSwitch = db.prepare("INSERT INTO switch_events (id, candidate_id, at, kind, ms, counted) VALUES (?, ?, ?, ?, ?, ?)");
const insertEval = db.prepare("INSERT INTO evaluations (candidate_id, state, result, error, provider, updated_at) VALUES (?, ?, ?, ?, 'demo', ?)");
const insertHr = db.prepare("INSERT INTO hr_scores (candidate_id, reviewer, reasoning, ai, growth, finance, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
const insertNote = db.prepare("INSERT INTO notes (id, candidate_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)");
const insertHistory = db.prepare("INSERT INTO history (id, candidate_id, from_status, to_status, changed_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");

const GROWTH =
  "I'd love to hear about something you've grown: a channel, a page, a community, a product, even a side project. What was it, and what moved the number?";

const problems = [];
function checkQuotes(name, steps, ev) {
  const said = steps.filter((s) => s.role === "candidate").map((s) => s.text.toLowerCase()).join("\n");
  for (const [k, c] of Object.entries(ev.ai.criteria)) {
    for (const quote of c.evidence) {
      if (ev.quoteIssues[k]?.includes(quote)) continue;
      if (!said.includes(quote.toLowerCase())) problems.push(`${name}: quote not in chat (${k}): ${quote}`);
    }
  }
}

function add(d) {
  const id = randomUUID();
  const { rows, startedAt, endedAt } = timeline(d.startMs, d.steps);
  const ended = d.ended !== false;
  const lastMsg = rows.length ? rows[rows.length - 1].at : startedAt;
  const stamp = ended ? endedAt : lastMsg;
  if (d.evaluation) checkQuotes(d.name, d.steps, d.evaluation);

  insertCandidate.run(
    id, d.ref, iso(startedAt - 60_000), iso(stamp), d.status, d.name, d.email, d.phone,
    `https://www.linkedin.com/in/${d.name.toLowerCase().replace(/[^a-z]+/g, "-")}-demo`, d.experience, iso(startedAt - 60_000),
    d.topicIndex, 0, d.steps.filter((s) => s.role === "candidate").length, iso(startedAt), ended ? iso(endedAt) : null,
    ended ? d.endedReason : null, d.switches?.filter((s) => s.counted).length ?? 0, d.pasteAttempts ?? 0,
  );
  rows.forEach((r, i) => insertMessage.run(randomUUID(), id, i + 1, r.role, r.text, r.topic, iso(r.at)));
  for (const s of d.switches ?? []) insertSwitch.run(randomUUID(), id, iso(startedAt + s.afterMs), s.kind, s.ms, s.counted ? 1 : 0);
  if (d.evaluation) insertEval.run(id, "done", JSON.stringify(d.evaluation), null, iso(endedAt + 40_000));
  for (const h of d.hr ?? []) insertHr.run(id, h.reviewer, h.reasoning, h.ai, h.growth, h.finance, iso(endedAt + h.afterMs));
  for (const n of d.notes ?? []) insertNote.run(randomUUID(), id, n.author, n.body, iso(endedAt + n.afterMs));
  for (const h of d.history ?? []) insertHistory.run(randomUUID(), id, h.from, h.to, h.by, h.reason ?? "", iso(endedAt + h.afterMs));
  console.log(`  ${d.status.padEnd(26)} ${d.name}`);
}

const now = Date.now();

// ---------- 1. Strong, shortlisted ----------

const ananya = [
  A("warmup", "Hi Ananya, good to meet you, and thanks for applying! Think of this as a relaxed chat. What are you working on these days?"),
  C("warmup", "I lead SEO and content for a D2C skincare brand. Mostly fixing why good pages don't rank and building a content engine around what people actually ask."),
  A("warmup", "Skincare is a crowded space, so getting found must take real work. What part of it do you enjoy most?"),
  C("warmup", "Figuring out why a page suddenly starts ranking. It feels like detective work."),
  A("finance", "Ha, the detective work. Grade is an investing company, so I'm curious: have you ever worked in finance, or followed the markets on your own?"),
  C("finance", "Not professionally, but I've been investing through SIPs for six years and I read a lot about it on weekends. I also write a small newsletter for friends on mutual fund basics."),
  A("finance", "A newsletter for friends is a nice way to learn. Is there something happening in markets or the economy right now that you have a view on?"),
  C("finance", "Yes. Everyone says small-cap valuations are fine because retail SIP flows keep rising. I think that's fragile. Those flows are mostly first-time investors who have never seen a 30% drawdown."),
  A("finance", "That's a sharp point about first-time investors. What would make you change your mind?"),
  C("finance", "If SIP stoppage ratios stayed low through a real correction, I'd admit the flows are stickier than I think. Right now the data only covers a rising market."),
  A("ai", "That makes sense. Now a bit about your work: how does AI show up in it today?"),
  C("ai", "Daily. I use it for keyword clustering, first drafts of briefs, and I built a small script that audits internal links and suggests fixes. I also track whether our pages get cited in ChatGPT and Perplexity answers."),
  A("ai", "Tracking citations is interesting. Walk me through one thing you actually shipped with it. What did you do, and what changed?"),
  C("ai", "The internal link audit. It crawls the site, scores each page by how many relevant links point to it, and writes a fix list. After we fixed the top 60 pages, organic clicks on those pages went up about 38% in two months."),
  A("ai", "Good detail. Is there a link I could pass on to the team?"),
  C("ai", "Sure. The tool is at https://github.com/ananya-iyer/link-audit and the newsletter is at www.ananyawrites.in/sip-basics."),
  A("growth", "Thanks, I'll pass those on. " + GROWTH),
  C("growth", "Our ingredient glossary. It went from about 4,000 to 31,000 monthly visits in five months. I rewrote each entry to answer the exact question people type, like 'can I use niacinamide with vitamin C', instead of a generic description."),
  A("growth", "That's a big jump. Why do you think answering the exact question worked so well?"),
  C("growth", "People searching ingredients are usually halfway through a routine and scared of mixing things wrong. A direct yes or no in the first line gets the click and the featured snippet. The old pages made them scroll."),
  A("growth", "How do you know it was the rewrite, and not something else, like a Google update?"),
  C("growth", "We rewrote half the entries first and left the rest. The rewritten half grew, the other half stayed flat for six weeks. Then we did the rest."),
  A("growth", "Smart way to check. What did you try that didn't work?"),
  C("growth", "Adding product links inside every entry. Clicks to products barely moved and bounce went up, because people came for an answer, not a sale."),
  A("wrapup", "Before we wrap up, is there anything you've made, grown, written or run that you'd like our team to see? A link is perfect."),
  C("wrapup", "The two links I shared are the best of it. No questions from me, I'm excited to hear what happens next."),
  A("wrapup", "Thank you, Ananya. That was a real pleasure. Our team will read the conversation and get back to you soon."),
];
add({
  ref: "GR-DEMO1", name: "Ananya Iyer", email: "ananya.iyer@example.com", phone: "9820011234", experience: "5+",
  status: "Shortlisted", startMs: now - 3 * DAY, steps: ananya, topicIndex: 4, endedReason: "completed",
  evaluation: {
    ai: {
      summary: "An SEO lead who builds her own tools and has real results to show. She thinks in incentives and spots gaming risks early.",
      criteria: {
        reasoning: q("Explained why the change worked in terms of what readers feel, and tested it with a half-and-half rollout. Her small-cap view has a clear reason.",
          ["People searching ingredients are usually halfway through a routine and scared of mixing things wrong", "Those flows are mostly first-time investors who have never seen a 30% drawdown"], 4, "high"),
        ai: q("Shipped a link audit tool with a measured result and shared a GitHub link. Verify on the call.",
          ["organic clicks on those pages went up about 38% in two months", "https://github.com/ananya-iyer/link-audit"], 4, "high"),
        growth: q("A real result with numbers, her part clear, a check that it was her change, and a failure she learned from.",
          ["It went from about 4,000 to 31,000 monthly visits in five months", "We rewrote half the entries first and left the rest"], 4, "high"),
        finance: q("A clear view with reasoning and a believable condition that would change her mind. No professional finance work.",
          ["If SIP stoppage ratios stayed low through a real correction, I'd admit the flows are stickier than I think"], 3, "medium"),
      },
      flags: [],
      hrQuestions: [
        "Show me the link audit tool running on a real site. What does the fix list look like?",
        "How did you separate the 38% rise from normal seasonal changes?",
        "Would the glossary approach work for investing terms on Grade? What would you change?",
      ],
    },
    quoteIssues: {}, needsReview: [],
  },
  hr: [{ reviewer: "Riya Menon", reasoning: 4, ai: 3, growth: 3, finance: 3, afterMs: 26 * 3600_000 }],
  notes: [{ author: "Riya Menon", body: "Strong. Wants to see the link audit tool live on the call.", afterMs: 26 * 3600_000 }],
  history: [{ from: "Chat completed", to: "Shortlisted", by: "Riya Menon", reason: "Great answers and real work to show", afterMs: 26 * 3600_000 }],
});

// ---------- 2. Average ----------

const rohan = [
  A("warmup", "Hi Rohan, thanks for applying! This is a relaxed chat, so no pressure. What are you working on these days?"),
  C("warmup", "I do content writing for a travel startup. Blogs and social posts mostly."),
  A("warmup", "Travel content sounds fun. What's the part of it you enjoy most?"),
  C("warmup", "Writing about places I have visited."),
  A("finance", "Nice. Grade is an investing company, so I'm curious: have you ever worked in finance, or followed the markets on your own?"),
  C("finance", "No finance job. I started a mutual fund SIP last year and I watch some YouTube channels about the stock market."),
  A("finance", "Starting a SIP is a good first step. Is there something happening in markets or the economy right now that you have a view on?"),
  C("finance", "The Nifty has been going up a lot, so I think it will keep going up. Many people are saying the same."),
  A("finance", "What would make you change your mind on that?"),
  C("finance", "I don't know. Maybe if there is some bad news."),
  A("ai", "That's fair. Let's talk about your work: how does AI show up in it today?"),
  C("ai", "I use ChatGPT to get ideas for blog titles and to fix my grammar. Sometimes to write a first draft which I then change."),
  A("ai", "Walk me through one thing you actually shipped with it. What did you do, and what changed?"),
  C("ai", "I made a list of 50 blog titles with it for next quarter. We have not published most of them yet so I can't say what changed."),
  A("growth", "Fair enough, it's early. " + GROWTH),
  C("growth", "Our Instagram page. It grew from 2k to 9k followers last year."),
  A("growth", "Nice. What do you think made it grow?"),
  C("growth", "We posted more regularly, almost every day, and used trending audio on reels."),
  A("growth", "Was there one post or change where you saw it jump?"),
  C("growth", "Not sure exactly. It grew slowly over the year."),
  A("wrapup", "Before we wrap up, is there anything you've made, grown, written or run that you'd like our team to see? A link is perfect."),
  C("wrapup", "Not right now, my work is on the company website and I don't have the link ready."),
  A("wrapup", "No problem at all. Thank you, Rohan. Our team will read the conversation and get back to you."),
];
add({
  ref: "GR-DEMO2", name: "Rohan Deshmukh", email: "rohan.deshmukh@example.com", phone: "9867045521", experience: "2–3",
  status: "Chat completed", startMs: now - 2 * DAY, steps: rohan, topicIndex: 4, endedReason: "completed",
  evaluation: {
    ai: {
      summary: "A content writer who uses AI for ideas and drafts. Answers are sensible but stay on the surface, and he has nothing shipped to show yet.",
      criteria: {
        reasoning: q("Explains growth with common reasons but doesn't dig into why people followed.",
          ["We posted more regularly, almost every day, and used trending audio on reels."], 2, "medium"),
        ai: q("Uses AI for titles and drafts. Nothing shipped with a result, no links.",
          ["I made a list of 50 blog titles with it for next quarter"], 2, "medium"),
        growth: q("A real result, but the reason is generic and he couldn't point to what moved it.",
          ["It grew from 2k to 9k followers last year.", "Not sure exactly. It grew slowly over the year."], 2, "medium"),
        finance: q("Follows the market and restates what others say. No view with reasoning.",
          ["The Nifty has been going up a lot, so I think it will keep going up."], 2, "medium"),
      },
      flags: [],
      hrQuestions: [
        "What was the best-performing piece you wrote, and why do you think it worked?",
        "What would you do if the SIP you started lost 15% in a month?",
        "Which Instagram posts brought the most followers, and why those?",
      ],
    },
    quoteIssues: {}, needsReview: [],
  },
});

// ---------- 3. Cancelled: tab switching ----------

const sanjayStart = now - 26 * 3600_000;
const sanjay = [
  A("warmup", "Hi Sanjay, thanks for applying! This is just a chat, so relax. What are you working on these days?"),
  C("warmup", "I manage performance marketing at a fintech lending app. Paid social and Google ads, around ₹40 lakh a month."),
  A("warmup", "That's real money to look after. What's the part of it you enjoy most?"),
  C("warmup", "Finding the one creative that suddenly cuts cost per install in half."),
  A("finance", "That must feel great. Grade is an investing company, so I'm curious: have you ever worked in finance, or followed the markets on your own?"),
  C("finance", "Yes, I work in lending, so I see credit data every day. I also trade a bit in options, mostly weekly Nifty."),
  N("finance", "You left this page for 14 seconds. That's 1 of 3."),
  A("finance", "Interesting that you see credit data. Is there something happening in markets or the economy right now that you have a view on?"),
  C("finance", "Unsecured lending is slowing after the RBI risk weight changes. I think the smaller NBFCs will struggle more than the banks."),
  N("finance", "You left this page for 9 seconds. That's 2 of 3."),
  A("finance", "What would make you change your mind on that?"),
  C("finance", "If funding costs for small NBFCs fall sharply, I'd rethink it."),
  N("finance", "You closed or reloaded this page. That's 3 of 3. Leaving again will end the chat."),
  A("ai", "Thanks for sticking with it. Let's talk about your work: how does AI show up in it today?"),
  C("ai", "I use it to write ad copy variations and to summarise campaign reports."),
  N("ai", "This chat has ended because you left the page more than 3 times. Thanks for your time."),
];
add({
  ref: "GR-DEMO3", name: "Sanjay Kulkarni", email: "sanjay.kulkarni@example.com", phone: "9970123456", experience: "3–5",
  status: "Cancelled: tab switching", startMs: sanjayStart, steps: sanjay, topicIndex: 2, endedReason: "tab_switching",
  switches: [
    { afterMs: 190_000, kind: "away", ms: 14_000, counted: true },
    { afterMs: 215_000, kind: "away", ms: 1_200, counted: false },
    { afterMs: 260_000, kind: "away", ms: 9_000, counted: true },
    { afterMs: 330_000, kind: "reopen", ms: null, counted: true },
    { afterMs: 420_000, kind: "away", ms: 31_000, counted: true },
  ],
  evaluation: {
    ai: {
      summary: "The chat ended early. Sanjay runs paid marketing and has a reasoned view on lending, but the AI and growth topics weren't covered.",
      criteria: {
        reasoning: q("Only the finance view is available. It links a rule change to who gets hurt, which is good reasoning.",
          ["I think the smaller NBFCs will struggle more than the banks."], null, "low"),
        ai: q("Only one short line on AI, with no detail or link.", ["I use it to write ad copy variations and to summarise campaign reports."], null, "low"),
        growth: q("The growth topic wasn't reached.", [], null, "low"),
        finance: q("A clear view with a reason, and a condition that would change it.",
          ["Unsecured lending is slowing after the RBI risk weight changes.", "If funding costs for small NBFCs fall sharply, I'd rethink it."], 3, "medium"),
      },
      flags: ["Answers during the finance topic came right after each time he left the page."],
      hrQuestions: [
        "What was happening each time you left the page during the chat?",
        "Tell me about the creative that cut cost per install in half. Why did it work?",
      ],
    },
    quoteIssues: {}, needsReview: [],
  },
  history: [{ from: "In progress", to: "Cancelled: tab switching", by: "System", reason: "4th counted tab switch", afterMs: 0 }],
});

// ---------- 4. In progress ----------

const fatima = [
  A("warmup", "Hi Fatima, good to meet you, and thanks for applying! What are you working on these days?"),
  C("warmup", "I'm a growth marketer at an edtech company. Mostly email and WhatsApp journeys for students who sign up and then go quiet."),
  A("warmup", "Bringing quiet students back sounds tricky. What's the part of it you enjoy most?"),
  C("warmup", "Reading the replies. Students tell you exactly why they left if you ask them in a friendly way."),
  A("finance", "That's a lovely way to learn. Grade is an investing company, so I'm curious: have you ever worked in finance, or followed the markets on your own?"),
  C("finance", "Not worked in it, but I invest in index funds and gold with my salary. I follow a couple of finance podcasts."),
  A("finance", "Is there something happening in markets or the economy right now that you have a view on?"),
  C("finance", "Gold prices. I think people are buying it out of fear, not because they understand it, and that usually ends badly."),
];
add({
  ref: "GR-DEMO4", name: "Fatima Sheikh", email: "fatima.sheikh@example.com", phone: "9765432109", experience: "3–5",
  status: "In progress", startMs: now - 6 * 60_000 - fatima.length * 40_000, steps: fatima, topicIndex: 1, ended: false,
});

// ---------- 5. Completed, with a quote that isn't in the chat ----------

const karthik = [
  A("warmup", "Hi Karthik, thanks for applying! This is a relaxed chat. What are you working on these days?"),
  C("warmup", "I'm the only marketer at a 20-person B2B SaaS company in Chennai. So everything: website, email, LinkedIn, some product copy."),
  A("warmup", "Wearing every hat, that must keep you busy. What's the part of it you enjoy most?"),
  C("warmup", "Launches. When a feature goes live and I get to tell the story."),
  A("finance", "Launch days sound exciting. Grade is an investing company, so I'm curious: have you ever worked in finance, or followed the markets on your own?"),
  C("finance", "Not really. My company sells software to accountants so I know a little about invoicing, but not investing."),
  A("finance", "That's completely fine. Is there something happening in markets, the economy or finance right now that you have a view on?"),
  C("finance", "I read that UPI fees might come back. I think it would hurt small shops but the big apps would be fine."),
  A("finance", "What would make you change your mind on that?"),
  C("finance", "If the fees are very small, then maybe nothing changes."),
  A("ai", "Fair enough. Let's talk about your work: how does AI show up in it today?"),
  C("ai", "A lot. I run our blog, newsletters, LinkedIn posts, ad copy, and customer support replies through AI. I also built a chatbot for our website and an automated lead scoring workflow."),
  A("ai", "That's a lot of areas. Walk me through one thing you actually shipped with it. What did you do, and what changed?"),
  C("ai", "The website chatbot. It answers questions about pricing and books demos. Demo bookings went up since we launched it."),
  A("ai", "Is there a link I could pass on to the team?"),
  C("ai", "I'll look for it, the site is under maintenance at the moment."),
  A("growth", "No problem. " + GROWTH),
  C("growth", "Our newsletter. It went from 300 to 2,100 subscribers in a year."),
  A("growth", "What do you think did most of that?"),
  C("growth", "I added a signup box at the end of every blog post, and I started writing about mistakes accountants make with invoicing, which people shared."),
  A("growth", "Why do you think the mistakes posts got shared?"),
  C("growth", "Accountants like sending them to clients. It saves them explaining the same thing again."),
  A("growth", "That makes sense. What did you try that didn't work?"),
  C("growth", "A giveaway. We got signups but most of them unsubscribed in a month."),
  A("wrapup", "Before we wrap up, is there anything you've made, grown, written or run that you'd like our team to see? A link is perfect."),
  C("wrapup", "My LinkedIn is where most of it is. No questions from me."),
  A("wrapup", "Thank you, Karthik. Our team will read the conversation and get back to you soon."),
];
const fakeQuote = "I ran a referral leaderboard that doubled our signups in two weeks";
add({
  ref: "GR-DEMO5", name: "Karthik Subramanian", email: "karthik.subramanian@example.com", phone: "9543211098", experience: "3–5",
  status: "Chat completed", startMs: now - 5 * 3600_000, steps: karthik, topicIndex: 4, endedReason: "completed", pasteAttempts: 2,
  evaluation: {
    ai: {
      summary: "A solo B2B marketer who uses AI across many areas. He gave one concrete project but no link, and his growth story is believable with a sensible reason.",
      criteria: {
        reasoning: q("Saw why accountants share the posts: it saves them work. Sensible, though not deep.", ["Accountants like sending them to clients. It saves them explaining the same thing again."], 3, "medium"),
        ai: q("Says he uses AI in many areas and built a chatbot, with no link and no numbers. Verify on the call.",
          ["I run our blog, newsletters, LinkedIn posts, ad copy, and customer support replies through AI", "Demo bookings went up since we launched it."], 3, "low"),
        growth: q("A real result with numbers and a reason, and a failure he learned from.",
          [fakeQuote, "A giveaway. We got signups but most of them unsubscribed in a month."], 3, "medium"),
        finance: q("No finance background. His view on UPI fees is plain and his condition is vague.",
          ["If the fees are very small, then maybe nothing changes."], 2, "medium"),
      },
      flags: ["Claims AI work in many areas, with no link or numbers."],
      hrQuestions: [
        "Show me the website chatbot. How do you know demo bookings went up because of it?",
        "Which of the AI areas you listed has the best result you can show?",
        "Tell me about the two times you tried to paste into the chat.",
      ],
    },
    quoteIssues: { growth: [fakeQuote] },
    needsReview: ["growth"],
  },
});

if (problems.length) {
  console.error("Demo data problems:\n" + problems.join("\n"));
  process.exit(1);
}
console.log(`Seeded 5 demo candidates into ${file}. Remove them with: node scripts/seed-demo.mjs --wipe-demo`);
