# How we collect candidate data, platform by platform

*Social Presence Officer hiring, Stage 2. Status as of 18 December 2026.*

## Summary

| Platform | Method | Login needed | Status today | Cost |
|---|---|---|---|---|
| Instagram | Instaloader (free library) | Dummy account `sumitcaps`, reusing its Brave login | **Working**, tested on 6 accounts | Free |
| LinkedIn | linkedin-api (free library) | Dummy account, reusing its Brave login | **Not working for personal profiles** | Free |
| YouTube | Google's official YouTube Data API | API key only | Built, not yet tested (no key yet) | Free |
| X | twscrape (free library) | 2–3 dummy X accounts | Built, not yet tested (no accounts yet) | Free |
| Any of the above | Apify (paid service), switched on in Settings | Apify token only | Built, not yet tested (no token yet) | $5 free credit a month, then pay per use |

All methods return the same set of numbers, so the scoring doesn't care which one collected the data:
- **Profile:** followers (or subscribers or connections) and bio.
- **Posts from the last 90 days:** date, caption, type (text, image, video or reel), likes, comments, shares, and views where the platform shows them.

## The common rules

- **Only the last 90 days** of posts are used.
- **Slow on purpose.** The tool waits a random 4–12 seconds between requests, so the traffic looks like a person browsing, not a bot.
- **A failure is never a zero.** If a platform can't be read, the candidate shows "could not be read" instead of a 0 score.
- **The raw data is kept.** Every result is saved untouched with its date, so any number can be checked later.
- **Nothing is scraped twice.** A profile that was already collected isn't fetched again unless asked.
- **No real company accounts.** Only dummy accounts are used.

## Instagram

**How:**
1. The tool uses Instaloader, a free open-source tool.
2. It reads Instagram the same way the website does in a browser, logged in as the dummy account `sumitcaps`.
3. Instead of typing the password, the tool reuses the login from Brave: three browser cookies, `sessionid`, `csrftoken` and `ds_user_id`, copied once.
   - We had to do it this way because Instagram blocked the direct password login with a security check.

**What happens for each candidate:**
1. Open the profile and read followers and bio (1 request).
2. Read posts newest first, 12 per request, until it passes the 90-day mark. A typical candidate needs 2–4 requests in total.
3. For each post, keep the date, caption, likes, comments and type (image, video or reel).

**What it can't get:** reel and video **views**. Instaloader no longer returns them. The other way to get them made Instagram reply "feedback_required", a warning that it was throttling the account, so the tool doesn't try.

**Tested on:**

| Account | Followers | Posts in 90 days | Avg likes | Avg comments |
|---|---|---|---|---|
| gradecapital | 2,732 | 0 (last post 14 Sep) | n/a | n/a |
| zerodhaonline | 333,718 | 39 | 384 | 8 |
| groww_official | 1,600,345 | 60 | 3,794 | 75 |
| raghavjuyal | 13,076,707 | 8 (see the bug below) | 197,234 | 835 |
| beingsalmankhan | 72,740,088 | 19 | 1,216,608 | 30,514 |
| dr.yokesharul | 1,006,975 | 51 (after the fix below) | not noted in this test | not noted in this test |

**Bug found and fixed:** up to 3 pinned posts sit at the top of a profile even when they're old. The tool stopped as soon as it saw an old post, so it missed everything after the pinned ones: dr.yokesharul showed 0 posts instead of 51. It now skips up to 3 old posts before stopping. Raghav Juyal's count of 8 was taken before the fix and needs re-running.

**Risks:**
- The dummy account can be throttled or blocked if we go too fast.
- If you log out of Instagram in Brave, the session ends, and the three cookies must be copied again.

**Speed:** about 30–60 seconds per candidate.

## LinkedIn

**How (planned):**
1. The tool uses linkedin-api, a free unofficial library that calls LinkedIn's internal website API as the dummy account (Sumit Sharma).
2. It reuses the Brave login through two cookies, `li_at` and `JSESSIONID`, because the account has no password set.

**What happens for each candidate:**
1. Read the profile: headline and followers.
2. Read their recent posts: likes, comments, shares and post date.

**What actually happened:**

| Test | Result |
|---|---|
| Read the dummy account's own profile | Worked |
| Zerodha **company** page | Worked: 626,590 followers, 93 posts in 90 days, with likes and comments |
| Arvind Kumar's **personal** profile | Failed. LinkedIn returned "410 Gone": it has retired the address the library uses to read personal profiles |
| The session itself | LinkedIn signed the dummy account out after a few requests, **twice** |

**Conclusion:** the free route doesn't work for candidates, because candidates have personal profiles. LinkedIn also detects the library and ends the session.

**Recommendation:** use **Apify for LinkedIn only**, switched on in Settings. Apify uses its own infrastructure and accounts, so there's no dummy account to keep logging back into. We stop using the dummy LinkedIn account for scraping.

## YouTube (bonus platform)

**How:** Google's **official** YouTube Data API. It's free, allowed, and needs no account, only an API key from Google Cloud.

**What happens for each candidate:**
1. Find the channel from its link or @handle and read subscribers (1 unit of quota).
2. Get the list of uploads from the last 90 days (1 unit for every 50 videos).
3. Read views, likes and comments for those videos (1 unit for every 50 videos).

**Cost:** about 3–5 units per candidate. The free allowance is 10,000 units a day, so this is effectively unlimited for us.

**This is the only platform where views are reliable,** because they come from Google directly.

**Status:** built, but not tested yet, because there's no key yet.

## X (bonus platform)

**How:**
1. The tool uses twscrape, a free library that reads X as logged-in dummy accounts.
2. Each account needs a username, password, email and the email's password. The library logs into the email to read X's verification codes.
3. Using 2–3 accounts spreads the load.

**What happens for each candidate:**
1. Read the profile: followers.
2. Read their tweets, newest first, back to 90 days: likes, replies, reposts and views. X shows views publicly, so they're included.

**Status:** built, not tested, because there are no X accounts yet.

**Known issue to fix before use:** it pauses after every tweet instead of after every page, so it will be slow. This is the same issue already fixed for Instagram.

## Apify (paid backup, any platform)

**How:**
- Apify is a paid scraping service with ready-made scrapers for each platform.
- It uses its own servers and accounts, so we need no dummy accounts and there's no risk to ours.
- The tool sends the profile link and gets back the same numbers as the free methods.

**Turning it on:** the **Settings** page has a toggle and a token box. When it's on, LinkedIn, Instagram and X go through Apify. YouTube always stays on the free official API.

**Cost:** about $0.05–0.30 per candidate. The free plan's $5 a month covers roughly 30–80 candidates.

**Status:** built but untested. The agent chose which Apify scrapers to use without checking them, so we need to verify them on 2–3 profiles once there's a token.

## What happens after collection

1. **The numbers are turned into measures:**
   - posts per week;
   - engagement rate, meaning likes plus comments as a share of followers;
   - median views, where available.
2. **The AI judgement is done by Claude Code, not an API.**
   - For each candidate the tool writes an assessment file with the resume text and post captions.
   - Claude reads it and scores the resume on finance, AI skills and proven numbers, quoting the resume.
   - Claude also scores the content on quality, finance relevance and credibility.
   - The tool checks every answer before accepting it.
3. **The rubric turns everything into a score out of 100** and ranks the candidates.

## Open decisions

1. **LinkedIn:** switch to Apify for LinkedIn. This needs an Apify token.
2. **When LinkedIn can't be read:** right now a failed LinkedIn read is treated like having no LinkedIn, so the candidate is "not eligible". We recommend splitting the two:
   - "no LinkedIn" → not eligible;
   - "couldn't be read" → retry, and not counted against the candidate.
3. **YouTube:** create the API key (about 5 minutes).
4. **X:** create dummy accounts, or skip X, since it's only a bonus.
