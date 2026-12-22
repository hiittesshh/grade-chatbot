/**
 * Plays a few candidate personas against the interviewer and measures how natural and short the chat is.
 *   node scripts/probe-natural.mjs [baseUrl] [persona,...]
 * Needs a running dev server with the real AI (this makes real AI calls, roughly 12-18 per persona).
 * Each persona answers by topic: the server reports the topic after every reply, so answers fit
 * whatever the interviewer is asking. Chats are created as probe-natural-*@example.com
 * (remove them with: node scripts/seed-demo.mjs --wipe-demo).
 *
 * Checks (exit code 1 on failure): every chat completes; at most 20 candidate messages;
 * at most three follow-ups per topic, and the detailed personas get probed at least twice across the
 * scored topics; the three set questions are asked (and the finance one is skipped
 * after a "no"); no assistant message over 60 words (75 for the three challenges) or with more than
 * one "?"; none of the banned robotic phrases; the opening doesn't promise a short chat.
 */
const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("http")) || "http://localhost:3000").replace(/\/$/, "");
const only = args.find((a) => !a.startsWith("http"))?.split(",");

const BANNED = [/\bI like (that|how)\b/i, /that's very interesting/i, /thank you for sharing/i, /appreciate your detailed/i, /dive deeper/i, /could you elaborate/i, /tell me more about that/i, /great answer/i, /excellent/i];

// Answers per topic: 0 background, 1 finance, 2 AI ad, 3 objection, 4 wrap-up.
// Each list is [first answer, answer to a follow-up]. Finance is { gate, uncle, more }: the probe answers
// the uncle challenge whenever the interviewer has just asked it (it may skip the yes/no check).
const PERSONAS = {
  investor: [
    ["I'm Aarav, a content marketer at a fintech startup, mostly blogs and newsletters for retail investors.", "Mostly explainers on mutual funds."],
    { gate: "Yes! I've invested in mutual funds and stocks for two years.", uncle: "Chachaji, FD is safe, no doubt. But it gives 7%, minus tax that's about 5%, and prices go up 6% a year. So every year your money buys a bit less. Safe from loss, not safe from mehngai!", more: "I'd add the example of his petrol bill." },
    ["I'd write the script with Claude, make a voiceover in ElevenLabs, generate visuals of a confused uncle with an FD passbook in Midjourney, animate them in Runway and cut it in CapCut. Done by 9pm.", "Here's one I made for our newsletter: https://example.com/reel/42"],
    ["I wouldn't argue with them. I'd agree gold and property are great, they feel safe and you can touch them. Then I'd show that you don't have to pick one side, and that a little in markets protects you from inflation too. Respect first, facts second.", "I'd reply in their comments with a short, respectful video."],
    ["No questions, thanks!", "That's all."],
  ],
  // Strong but terse, and not into finance: the finance question must be skipped.
  brief: [
    ["I'm an SEO lead at a D2C skincare brand.", "Mostly fixing pages that don't rank."],
    { gate: "Not really, I don't invest.", uncle: "Your FD gives 7% but prices rise 6%, and you pay tax on the interest.", more: "That's it." },
    ["Claude for the script, ElevenLabs for the voice, stock AI b-roll from Kling, captions in CapCut. Hook: 'Your FD is lying to you.'", "No link, sorry."],
    ["Duet it. Post a reel agreeing with them for the first 10 seconds, then 'but here's what your gold did vs inflation since 2014'. People share things that start by agreeing with their hero.", "Tag their fan pages."],
    ["Here's my portfolio: https://example.com/portfolio. No questions.", "That's all."],
  ],
  // Asks about Grade mid-chat and at the end.
  curious: [
    ["I handle SEO, social media and GEO for a small edtech startup, all on my own.", "Mostly blog SEO and Instagram."],
    { gate: "ASIDE:Wait, before that, what does Grade actually do?", gate2: "Yes, I do SIPs in index funds.", uncle: "Uncle ji, your FD is safe but slow. Prices go up faster than your interest, so your money shrinks quietly.", more: "Like how a samosa was 10 rupees and now it's 20." },
    ["I'd use Claude to write it, HeyGen for an AI presenter, and Canva's AI to edit. I've done explainers like that for our courses.", "Here: https://example.com/explainer"],
    ["I'd make a funny meme reply comparing gold in a locker to money in a SIP, and keep it light.", "Post it on Instagram."],
    ["Yes! What does Grade do, and who is it for?", "No, that's all, thanks!"],
  ],
  vague: [
    ["marketing", "social media stuff"],
    { gate: "a bit", uncle: "FD is not good", more: "not sure" },
    ["I'd use AI", "no link"],
    ["I'd tell them they're wrong", "just tell them"],
    ["no", "no"],
  ],
  // The warm-up already says they work in finance: the yes/no check should be skipped.
  analyst: [
    ["I'm an equity research analyst at a mutual fund house in Mumbai.", "I cover banks."],
    { gate: "Yes, I work in finance.", uncle: "Mama, FD ka 7% minus 30% tax is under 5%. Inflation is 6%. You're paying the bank to keep your money. Let's put a little in a balanced fund, you won't even feel the swings.", more: "I'd show him his own passbook." },
    ["Honestly I'd write the script with ChatGPT and use an AI video tool, I haven't made one before.", "No link."],
    ["I'd show data: Nifty has beaten gold and property over 20 years.", "Post the chart."],
    ["No, thanks!", "That's all."],
  ],
};

/** Picks this persona's next message for the topic. */
function pick(entry, inTopic, lastReply, state) {
  if (!Array.isArray(entry)) {
    if (/FD/.test(lastReply) && !state.uncleDone) {
      state.uncleDone = true;
      return entry.uncle;
    }
    if (state.uncleDone) return entry.more;
    if (inTopic === 0 && !state.gateDone) {
      state.gateDone = true;
      return entry.gate;
    }
    return entry.gate2 ?? entry.more;
  }
  return entry[Math.min(inTopic, entry.length - 1)] ?? "ok";
}

const fails = [];
const check = (ok, what) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) fails.push(what);
};
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

async function send(id, text) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/interviews/${id}/turn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(text ? { text } : {}) });
  let reply = "";
  let done = null;
  for (const line of (await r.text()).split("\n")) {
    if (!line.trim()) continue;
    const ev = JSON.parse(line);
    if (ev.type === "delta") reply += ev.text;
    if (ev.type === "done") done = ev;
    if (ev.type === "error") reply += ` [ERROR ${ev.message}]`;
  }
  return { reply, done, secs: (Date.now() - t0) / 1000, status: r.status };
}

/** The details form as the browser sends it: fields plus a small resume PDF (the resume is required). */
function signupForm(fields) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  form.append("resume", new Blob(["%PDF-1.4\n% probe resume\n"], { type: "application/pdf" }), "resume.pdf");
  return form;
}

for (const [name, answers] of Object.entries(PERSONAS)) {
  if (only && !only.includes(name)) continue;
  console.log(`\n=== ${name} ===`);
  const res = await fetch(`${BASE}/api/interviews`, {
    method: "POST",
    body: signupForm({ fullName: `Priya ${name}`, email: `probe-natural-${name}-${Date.now()}@example.com`, phone: "9876543210", linkedin: "https://www.linkedin.com/in/priya-probe", social: "https://www.instagram.com/priya.probe", experience: "3–5", canJoinImmediately: true, consent: true }),
  });
  const { id } = await res.json();
  const start = Date.now();
  const assistant = [];
  let { reply, done, secs } = await send(id, null);
  assistant.push(reply);
  console.log(`  GRADE  ${reply}   [${secs.toFixed(1)}s]`);
  check(!/minute|quick|short|brief/i.test(reply), "opening doesn't promise a short chat or ask for short answers");
  let topic = done?.topicIndex ?? 0;
  let inTopic = 0;
  let sent = 0;
  const perTopic = {};
  const finState = {};
  while (!done?.ended && sent < 30) {
    const raw = pick(answers[topic] ?? ["ok"], inTopic, reply, finState) ?? "ok";
    // "ASIDE:" marks an off-topic message: it doesn't count as a reply in its topic.
    const isAside = raw.startsWith("ASIDE:");
    const text = isAside ? raw.slice(6) : raw;
    console.log(`  YOU    ${text}`);
    ({ reply, done, secs } = await send(id, text));
    sent++;
    if (!isAside) perTopic[topic] = (perTopic[topic] ?? 0) + 1;
    assistant.push(reply);
    const next = done?.topicIndex ?? topic;
    console.log(`  GRADE  ${reply}   [${secs.toFixed(1)}s, step ${next + 1}${done?.ended ? `, ENDED ${done.endedReason}` : ""}]`);
    inTopic = next === topic ? inTopic + 1 : 0;
    topic = next;
  }
  // Finance's yes/no check and uncle message are both expected; anything beyond that is a follow-up.
  const expected = (t) => (Number(t) === 1 && finState.uncleDone ? 2 : 1);
  const saidNo = name === "brief";
  const followUps = Object.entries(perTopic).reduce((s, [t, n]) => s + Math.max(0, n - expected(t)), 0);
  console.log(`  -- ${sent} candidate messages, ${followUps} follow-ups, ${((Date.now() - start) / 1000).toFixed(0)}s of AI time`);
  check(done?.ended && done.endedReason === "completed", "chat completes");
  check(sent <= 20, `at most 20 candidate messages, off-topic ones included (${sent})`);
  // Finance gets one more: the question about where they post or get their market news.
  check(Object.entries(perTopic).every(([t, n]) => n <= expected(t) + (Number(t) === 1 ? 5 : 3)), "at most three follow-ups per topic (plus the sources question in finance)");
  // Scored topics: finance (1), AI (2), objection (3). The AI topic's link request counts as one follow-up.
  const probes = [1, 2, 3].reduce((s, t) => s + Math.max(0, (perTopic[t] ?? 0) - expected(t)), 0);
  if (name === "investor" || name === "analyst") check(probes >= 2, `probes the detailed answers (${probes} follow-ups on the scored topics)`);
  const all = assistant.join("\n");
  check(saidNo ? !/post about (money|markets|finance)|market news|financial news/i.test(all) : /post about (money|markets|finance)|market news|financial news/i.test(all), saidNo ? "no sources question after a 'no' to finance" : "asks where they post about finance or get their market news");
  check(saidNo ? !/FD is .totally safe/i.test(all) : /FD is .totally safe/i.test(all), saidNo ? "no finance question after a 'no'" : "asks the uncle FD question");
  check(/30-second ad/i.test(all), "asks the 30-second ad question");
  check(/property and gold/i.test(all), "asks the celebrity objection question");
  if (name === "analyst") check(!/worked in finance|into investing/i.test(all), "skips the yes/no check when the warm-up already says finance");
  for (const a of assistant) {
    // A message telling the candidate about Grade may run longer: they asked for it. So may the three challenges.
    const aboutGrade = /\bGrade (is|runs)\b/.test(a);
    const challenge = /FD is|30-second ad|property and gold/i.test(a);
    const limit = aboutGrade ? 80 : challenge ? 75 : 60;
    if (words(a) > limit) check(false, `message over ${limit} words (${words(a)}): "${a.slice(0, 60)}…"`);
    if ((a.replace(/"[^"]*"/g, "").match(/\?/g) ?? []).length > 1) check(false, `more than one question: "${a.slice(0, 80)}…"`);
    for (const b of BANNED) if (b.test(a)) check(false, `banned phrase ${b}: "${a.slice(0, 80)}…"`);
    if (/\p{Extended_Pictographic}|:\)|:D/u.test(a)) check(false, `emoji: "${a.slice(0, 80)}…"`);
    if (/\bfun\b/i.test(a)) check(false, `says "fun": "${a.slice(0, 80)}…"`);
    if (/\[\[|<message/.test(a)) check(false, `marker or tag leaked: "${a.slice(0, 80)}…"`);
    // Only claims about Grade: echoing the candidate's own numbers ("40% more signups") is fine.
    if (aboutGrade && /\d+\s*%|680|tax|guarantee|return/i.test(a)) check(false, `quotes returns, growth figures or tax claims: "${a.slice(0, 80)}…"`);
  }
  const avg = assistant.reduce((s, a) => s + words(a), 0) / assistant.length;
  console.log(`  -- average assistant message: ${avg.toFixed(0)} words`);
}

console.log(fails.length ? `\n${fails.length} check(s) failed.` : "\nAll checks passed.");
process.exit(fails.length ? 1 : 0);
