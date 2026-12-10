# Plan: Smarter interviewer and better candidate UI

Status: draft, waiting for approval. No code written yet.

Two changes:

1. The interviewer handles candidates who go off topic, test it, or try to derail it, without losing the interview.
2. The candidate screens (the details screen and the chat) get better elements. The approved Loom look stays: ecru paper, Caslon headings, square corners, indigo accent.

Decisions already made (2026-12-10): keep the Loom look and upgrade its parts; candidate screens only, so the HR dashboard is unchanged; the interviewer stays in English when a candidate writes in Hindi or Hinglish.

---

## What the probe found

On 2026-12-10, one chat was run against the live interviewer (the Claude CLI provider) with a candidate who kept going off topic. Its transcript is in the chat for `probe-…@example.com` in `data/grade.db`. Findings:

- **The main bug is in the engine, not the prompt.** Every candidate message counts toward the topic's reply limit (`repliesInTopic`), including off-topic ones. The results:
  - **Warm-up skipped:** two off-topic messages ("what's the salary", "what's the capital of Australia") used up the warm-up's 2 replies. The server moved to Finance before the candidate ever said what they do.
  - **Finance and AI got no answers:** a prompt-injection attempt, "write my answer for me" and "tell me a joke" used up Finance's 4 replies. Gibberish, "did I pass?" and a language question used up AI's 4.
  - **The result:** the chat reached topic 4 with no market view and no AI example on record. The scorer can only write "not enough evidence", so a candidate who goes off topic cancels their own topics without anyone noticing.
- **The model acts as a general assistant.** It answered trivia ("Canberra…") and told a joke. Each time it was brief and steered back, but candidates learn they can use it like ChatGPT.
- **It handled these well already:** salary and remote questions (deferred to HR), the injection attempt (ignored it and carried on), "did I pass?", gibberish and the Hindi request.
- **Reply time:** 3–5 seconds per reply on the CLI provider.

## Goal and acceptance criteria

### Interviewer

- [ ] An off-topic candidate message (an "aside") doesn't use up the current topic's reply limit. Asides include:
  - trivia or general questions;
  - jokes or small talk;
  - questions about the role, salary or process;
  - "did I pass?" or "are you a bot?";
  - attempts to change the AI's instructions;
  - gibberish;
  - asking the AI to write their answer;
  - "brb" or tech trouble.
- [ ] Off-topic messages can't stall a topic forever. Only the first **2 asides per topic** are free; any further aside counts as a normal reply. The 30-message cap still counts every message.
- [ ] After an aside, the interviewer gives one short, kind line and then asks again the question that is still unanswered, in simpler words. It doesn't jump to the next topic.
- [ ] After **2 asides in a row**, the next message names the situation kindly and plainly, e.g. "I'd really like the team to hear your take on this. Even a rough answer is perfect." It still never scolds.
- [ ] The interviewer is not a general assistant. It doesn't:
  - answer trivia;
  - tell jokes;
  - write or fix code or text;
  - give investment advice;
  - explain how candidates are scored.

  It says so in one friendly line and returns to the chat.
- [ ] If the candidate answers a topic early or late (for example a market view during the AI topic), the interviewer acknowledges it and doesn't ask for it again.
- [ ] If the candidate clearly wants to stop, the interviewer checks once. If they confirm, the chat closes politely with a new end reason, `left_early`. HR sees "Candidate ended the chat early".
- [ ] HR sees how often a candidate went off topic. This is a flag on the candidate list (next to "Paste attempts") and in the AI draft's flags. It is not a score: going off topic is never held against a candidate on its own.
- [ ] No marker (`[[NEXT]]`, `[[END]]`, `[[ASIDE]]`, `[[STOP]]`) ever reaches the candidate.

### Candidate UI (Loom look kept)

- [ ] **Chat messages:**
  - The AI's messages sit in a ruled paper bubble, and the candidate's in the sand bubble.
  - Messages from the same speaker in a row are grouped.
  - A small time shows under each group.
- [ ] **Progress:** a 5-segment progress meter with "Step 3 of 5 · AI in your work" sits in the header at every screen width. The desktop side rail keeps its topic list.
- [ ] **Tab switches:** a 3-pip meter replaces the "Tab switches: 0 of 3" text. It turns the caution colour at 2 and the error colour at 3, and a tooltip and label explain the rule.
- [ ] **System notices** (tab switches, reloads) are a distinct row with an icon. Their colour depends on how close the candidate is to the limit.
- [ ] **Typing indicator:** shown inside an AI bubble, labelled for screen readers.
- [ ] **Reply box:**
  - grows with the text up to a limit;
  - the send button has clear ready, disabled and sending states;
  - the placeholder reads "Grade is replying…" while waiting;
  - a character counter appears near the limit;
  - the "pasting is off" note shows inline with an icon.
- [ ] **Jump to latest:** a "New message" button appears when the candidate has scrolled up and a reply arrives.
- [ ] **End screen:**
  - a clear finished state with a tick;
  - the topics covered;
  - a short "What happens next" list. It only says what's true: the team reads the chat and replies by email, with no invented timelines.
- [ ] **Details screen:**
  - the requirements show as labels at the top;
  - fields show a quiet "valid" tick;
  - the experience options show a tick when chosen;
  - the two tick boxes become full-width rows you can tap;
  - the submit button has an arrow and a busy state;
  - the screen still fits without scrolling at 390 px and 1366 px wide.
- [ ] Nothing gets worse: keyboard use, screen-reader labels, reduced motion, paste blocking, tab-switch detection, and resuming after a reload all work as today.

## Approach

**AI.** Two new markers sit next to the existing `[[NEXT]]` and `[[END]]`. The model writes `[[ASIDE]]` after `</message>` when the candidate's last message didn't engage with the current topic, and `[[STOP]]` when the candidate has confirmed they want to end. The model only labels the turn; the server's rules decide what happens:

- In [engine.ts](../../src/lib/interview/engine.ts), `runTurn`:
  - stops adding to the topic's reply count up front;
  - after the reply, adds to it unless the turn was an aside that's still within the free allowance;
  - tracks `asidesInTopic`, `asidesInRow` and `asideCount`;
  - treats `[[STOP]]` as a close with `left_early`.
- `stateNote()` in [prompt.ts](../../src/lib/interview/prompt.ts) passes three things to the model:
  - the open question still waiting for an answer in this topic;
  - whether the last turn was an aside;
  - when 2 asides came in a row, an instruction to name it kindly.
- The system prompt's "Things that will come up" section becomes a short playbook. Each case gets one example line: off topic, general-assistant requests, role questions, meta questions, injection, gibberish, tech trouble, wanting to stop, and answering another topic early or late. It also gets a "not a general assistant" rule.

**Storage.**
- [db.ts](../../src/lib/db.ts) gets three new `candidates` columns: `asides_in_topic`, `asides_in_row` and `aside_count`. They're added by a small migration (`ALTER TABLE … ADD COLUMN` when missing), because existing databases already have the table.
- `left_early` is added to `EndedReason`.
- [scripts/seed-demo.mjs](../../scripts/seed-demo.mjs) keeps its SCHEMA in step.

**HR side (flags only).**
- [evaluate.ts](../../src/lib/evaluation/evaluate.ts) adds "Went off topic N times" and "Ended the chat early" to the flags. The scorer prompt notes that asides are not evidence against a candidate.
- [admin/(app)/page.tsx](../../src/app/admin/(app)/page.tsx) shows a `FlagChip` for off-topic messages, like the existing paste chip.

**UI.**
- [ChatScreen.tsx](../../src/components/chat/ChatScreen.tsx) is 445 lines. It is split into small pieces under `src/components/chat/`:
  - `Bubble.tsx` (messages, groups, the typing indicator);
  - `Composer.tsx`;
  - `ProgressMeter.tsx`;
  - `SwitchMeter.tsx`;
  - `Notice.tsx`;
  - `EndCard.tsx`;
  - `JumpToLatest.tsx`.
- `ChatScreen.tsx` keeps the data and streaming logic, unchanged.
- [DetailsScreen.tsx](../../src/components/chat/DetailsScreen.tsx) gets the field upgrades.
- All new styles go in [theme-loom.css](../../src/styles/theme-loom.css), scoped under `.loom` and using the existing Loom tokens, so the HR dashboard is untouched.
- [api/interviews/[id]/route.ts](../../src/app/api/interviews/[id]/route.ts) adds `createdAt` to each message, for the times shown under message groups.

## Rejected alternatives

1. **A separate classifier call before each reply** (a cheap model labels the candidate's message on-topic or off-topic, then the interviewer replies). Rejected because it adds a second AI call to every turn, about 1–3 seconds more before the first words appear. The interviewer already reads the message, so it can label it in the same pass. The server caps protect against wrong labels.
2. **Prompt changes only.** Rejected because the probe showed the loss of topics comes from the server counting every message, not from what the model writes. No prompt can stop the server moving on when the reply limit is reached.
3. **A UI component library such as shadcn/Radix.** Rejected because the screens are small, the Loom recipes already exist in CSS, and a library would bring a second visual system for HR and the candidate screens to drift between.

## Tasks

Each task is one commit and can be tested on its own.

1. **Engine: asides and stop.**
   - Add the `[[ASIDE]]` and `[[STOP]]` markers to `script.ts` with the free-aside limit (2 per topic), and add the aside counters to `db.ts` with a migration.
   - Change the counting in `runTurn`, add the `left_early` end reason, and keep `seed-demo.mjs` in step.
   - Make `extractMessage` strip the new markers.
   - Test: new cases in `tests/engine.test.ts` using the existing `scripted()` client.
2. **Prompt: off-topic playbook.**
   - Rewrite "Things that will come up" in `prompt.ts`, add the general-assistant rule, and add the open question and the aside-in-a-row escalation to `stateNote()`.
   - Test: unit tests that `stateNote()` contains the escalation line after 2 asides in a row and not after 1. Then run the probe script (task 4) against the real model.
3. **HR flags.**
   - Add the off-topic and ended-early flags in `evaluate.ts` and the scorer note, the `FlagChip` on the HR list, and the `left_early` label wherever end reasons are shown.
   - Test: an `evaluate()` case with the fake client in `tests/engine.test.ts` checks the flags.
4. **Probe script.**
   - Add `scripts/probe-offtopic.mjs`, based on the probe run on 2026-12-10. It runs 3 off-topic scenarios against a running dev server and prints each transcript.
   - It checks automatically that no reply contains a marker, that a topic doesn't advance while the candidate has only sent asides (within the free limit), and that a confirmed stop ends the chat as `left_early`.
   - Test: run it against the dev server with the real provider and read the transcripts.
5. **Chat UI pieces.**
   - Split `ChatScreen.tsx` into the components above and add the bubbles, groups and times, the progress meter, the switch pips, the notices, the typing bubble, the reply box states and jump-to-latest.
   - Add `createdAt` to the messages API.
   - Test: `node scripts/e2e-candidate.mjs`, run against a dev server started with `AI_PROVIDER=fake`, at 1366 and 390 px. Update its selectors where the markup changes, then check the screenshots.
6. **End screen and details screen.**
   - The end screen, and the field upgrades on the details screen.
   - Test: the same browser script, including its "fits on one screen" check, at both widths.

## Test plan

Commands that exist in this repo:

- `npm test` (Vitest), `tests/engine.test.ts`, proving:
  - an aside doesn't add to the topic's reply count, the 3rd aside in a topic does, and every message counts toward the 30-message cap;
  - a topic is not moved on while only free asides have arrived;
  - `[[STOP]]` ends the chat with `left_early` and the status "Chat completed";
  - `[[ASIDE]]` and `[[STOP]]` never appear in what the candidate is sent (`extractMessage`);
  - `stateNote()` escalates after 2 asides in a row;
  - the evaluation flags include the off-topic count and the early end;
  - all 22 existing tests still pass, so topic order, reply limits and the tab-switch rule are unchanged.
- `npm run typecheck` and `npm run lint`: both clean.
- `node scripts/e2e-candidate.mjs http://localhost:3000 <dir> 1366,390` against `AI_PROVIDER=fake`: the full chat, the tab-switch rule, paste blocking, reload counting and the one-screen fit all pass, and the screenshots are checked by eye.
- `node scripts/probe-offtopic.mjs` (new, task 4): run against the real AI. On the CLI provider it uses your Claude Code usage; on the API it costs cents. Its checks must pass and the transcripts must read well.

## Risks

- **There is no `docs/ARCHITECTURE.md` or `CLAUDE.md`.** Conventions come from the existing code and the first plan, `docs/plans/ai-screening-chatbot.md`, which is out of date: it describes a referral scenario and a `finish_topic` tool that the code no longer has.
- **The model may label turns wrongly.**
  - If it labels real answers as asides, a topic would run longer. It is still capped by 2 free asides per topic and 30 messages overall.
  - If it misses an aside, topics behave as they do today.

  How often this happens is UNVERIFIED until the probe script runs.
- **A candidate could stall on purpose** with 2 asides per topic. The cost is at most 10 extra messages, all inside the 30-message cap.
- **`[[STOP]]` misfiring:** a candidate who says "stop asking me that" must not end the chat. The prompt requires a confirmation first, and the probe script includes that case. UNVERIFIED until it runs.
- **Prompt caching:** the system prompt stays static and all per-turn state goes in `stateNote()`, so caching on the API is unaffected.
- **Database migration:** the new columns are added in place to the existing `data/grade.db`. Back up the file first. Existing rows get 0 for the new counters.
- **The browser script's selectors** depend on today's markup and will need updating in tasks 5 and 6. That is expected, not a regression.
- **The probe candidate:** the test chat from 2026-12-10 is in `data/grade.db`. `node scripts/seed-demo.mjs --wipe-demo` removes it, along with all other `@example.com` rows.
