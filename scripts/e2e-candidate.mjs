/**
 * Browser check of the candidate side. Run against a dev server started with AI_PROVIDER=fake:
 *   node scripts/e2e-candidate.mjs [baseUrl] [screenshotDir] [widths]
 * Fills the details screen, runs a full chat, checks the tab-switch rule, paste blocking and
 * reload counting, and saves screenshots. Exits non-zero on any failed check.
 */
import puppeteer from "puppeteer";
import fs, { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const BASE = process.argv[2] || "http://localhost:3000";
const OUT = process.argv[3] || "e2e-shots";
const WIDTHS = (process.argv[4] || "1366,390").split(",").map(Number);
mkdirSync(OUT, { recursive: true });

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Counted tab switches for this chat, read straight from the database (the candidate's page never shows it). */
async function switchCount(page) {
  const id = page.url().split("/chat/")[1];
  const db = new DatabaseSync(path.resolve("data/grade.db"), { readOnly: true });
  try {
    return db.prepare("SELECT switch_count AS n FROM candidates WHERE id = ?").get(id)?.n;
  } finally {
    db.close();
  }
}

async function fits(page) {
  return page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
}

async function waitIdle(page, timeout = 30000) {
  // Idle = no typing indicator and no streaming: the reply box is enabled again or the chat ended.
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Grade is typing"]') && (document.querySelector("#reply:not([placeholder^='Grade is replying'])") || document.querySelector("[data-endcard]")),
    { timeout },
  );
  await sleep(150);
}

async function run(width) {
  const height = width < 600 ? 844 : 768;
  const browser = await puppeteer.launch({ headless: true, args: [`--window-size=${width},${height}`] });
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 600, hasTouch: width < 600 });
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${width}-${name}.png`) });
  const tag = `${width}:`;

  // 1. Details screen
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await shot("1-details");
  // Desktop: the whole details screen fits without scrolling. Phone: it scrolls, but the rules come before the Start button.
  if (width >= 1024) check((await fits(page)) <= 0, `${tag} details screen fits (${await fits(page)}px over)`);
  else check(await page.evaluate(() => { const r = document.getElementById("start-h"); const b = document.querySelector("button[type=submit]"); return !!r && !!b && r.getBoundingClientRect().top < b.getBoundingClientRect().top; }), `${tag} "Before you start" sits above the Start button`);

  await page.click("button[type=submit]");
  await sleep(300);
  await shot("1b-details-errors");
  check((await page.$$("[role=alert]")).length >= 5, `${tag} empty form shows field errors`);
  if (width >= 1024) check((await fits(page)) <= 0, `${tag} details screen with errors fits (${await fits(page)}px over)`);

  const email = `e2e-${width}-${Date.now()}@example.com`;
  await page.type("#f-fullName", "Priya Sharma");
  await page.type("#f-email", email);
  await page.type("#f-phone", "9876543210");
  // An invalid LinkedIn value shows the error; a valid one clears it.
  await page.type("#f-linkedin", "priya");
  await page.click("button[type=submit]");
  await sleep(300);
  check(await page.evaluate(() => document.getElementById("f-linkedin-err")?.textContent === "Enter a valid link"), `${tag} invalid LinkedIn shows the error`);
  await page.click("#f-linkedin");
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyA");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  await page.type("#f-linkedin", "linkedin.com/in/priya-sharma");
  check(await page.evaluate(() => !document.getElementById("f-linkedin-err")), `${tag} LinkedIn error clears once edited`);
  await page.type("#f-social", "instagram.com/priya.creates");
  // Resume: a small PDF, picked through the hidden file input.
  const resumePath = path.join(OUT, "resume.pdf");
  fs.writeFileSync(resumePath, "%PDF-1.4\n% e2e resume\n");
  await (await page.$("#f-resume-file")).uploadFile(resumePath);
  await sleep(200);
  check(await page.evaluate(() => /resume\.pdf/.test(document.querySelector(".cv--picked")?.textContent ?? "")), `${tag} picked resume shows its name`);
  await page.click('[role=radio][aria-checked=false]:nth-child(2)'); // "3–5"
  await page.click("#f-canJoinImmediately");
  await page.click("#f-consent");
  await shot("1c-details-filled");
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.click("button[type=submit]")]);
  check(/\/chat\//.test(page.url()), `${tag} lands in the chat`);

  // 2. Greeting: the typing dots show at once, then the greeting streams in.
  await page.waitForFunction(() => (document.querySelector("[role=log]")?.innerText ?? "").length > 20, { timeout: 30000 });
  check(await page.evaluate(() => /^Step 1 of 5$/.test(document.querySelector(".progress__text")?.textContent ?? "")), `${tag} header shows "Step 1 of 5" and no topic name`);
  await waitIdle(page);
  const greeting = await page.evaluate(() => document.querySelector("[role=log]")?.innerText ?? "");
  check(/Hi Priya/.test(greeting), `${tag} greets by first name`);
  check(!/\[\[/.test(greeting), `${tag} no markers shown`);
  await shot("2-greeting");

  // 3. Paste is blocked
  await page.focus("#reply");
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "pasted text");
    document.querySelector("#reply").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await sleep(200);
  check((await page.$eval("#reply", (el) => el.value)) === "", `${tag} paste is blocked`);
  check(await page.evaluate(() => document.body.innerText.includes("Pasting is turned off")), `${tag} paste note shown`);

  // 4. A few replies
  const answers = ["I run content and SEO for a skincare brand", "Finding why pages rank", "Not really, but I follow the markets a bit", "I think rate cuts will lift small caps"];
  for (const a of answers) {
    await page.type("#reply", a);
    await page.click('button[aria-label="Send"]');
    await waitIdle(page);
  }
  await shot("3-mid-chat");

  // 5. Tab switches (desktop only: headless phones don't change visibility the same way)
  if (width >= 600) {
    const other = await browser.newPage();
    await other.bringToFront();
    await sleep(800); // under 2 seconds: not counted
    await page.bringToFront();
    await sleep(600);
    check((await switchCount(page)) === 0, `${tag} a short switch is not counted`);
    await other.bringToFront();
    await sleep(2600); // counted
    await page.bringToFront();
    await sleep(800);
    check((await switchCount(page)) === 1, `${tag} a 2.6s switch is recorded for HR`);
    check(await page.evaluate(() => !/left this page|of 3/i.test(document.body.innerText) && !document.querySelector("[data-switches]")), `${tag} the candidate sees no switch counter or notice`);
    await other.close();
    await shot("4-after-switch");
  }

  // 6. Reload counts as one switch and resumes the chat
  const before = await page.evaluate(() => document.querySelectorAll("[role=log] > *").length);
  await page.reload({ waitUntil: "networkidle0" });
  await waitIdle(page);
  const after = await page.evaluate(() => document.querySelectorAll("[role=log] > *").length);
  check(after >= before, `${tag} chat resumes after reload (${before} -> ${after} items)`);
  check((await switchCount(page)) >= 1, `${tag} reload recorded as a switch for HR`);
  check(await page.evaluate(() => !/closed or reloaded this page/.test(document.body.innerText)), `${tag} no reload notice shown`);
  await shot("5-after-reload");

  // 7. Finish the chat
  for (let i = 0; i < 30; i++) {
    const done = await page.evaluate(() => !!document.querySelector("[data-endcard]"));
    if (done) break;
    await page.type("#reply", `Answer number ${i + 1}, with a bit of detail.`);
    await page.click('button[aria-label="Send"]');
    await waitIdle(page);
  }
  check(await page.evaluate(() => document.querySelector("[data-endcard]")?.getAttribute("data-endcard") === "completed" && document.body.innerText.includes("That's everything") && document.body.innerText.includes("What happens next")), `${tag} chat reaches the end card`);
  check(!(await page.$("#reply")), `${tag} reply box is gone after the end`);
  await shot("6-end");

  await browser.close();
}

for (const w of WIDTHS) {
  try {
    await run(w);
  } catch (e) {
    failures.push(`${w}: crashed: ${e.message}`);
    console.log(`FAIL ${w}: crashed: ${e.message}`);
  }
}
console.log(failures.length ? `\n${failures.length} check(s) failed` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
