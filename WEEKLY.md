# WEEKLY.md — your whole job

**One sitting a week, ~20 minutes. Sunday is suggested; the point is the same slot every week.**

Everything a machine can do runs without you. What's left needs a human because
Instagram publishing isn't wired to an API, numbers come from the Insights screen,
and only a person can say whether the account is worth following.

---

## The Sunday sitting

### 1 · Start the machine (1 minute, then it runs on its own)

Open Claude Code in `~/Desktop/contengine` and paste:

```
Read CLAUDE.md and WEEKLY.md, then run `npm run tap`.
Do the MACHINE action the tap names under "3. MACHINE" and only that action.
Copy is verbatim — never write, rewrite or tighten slide copy; flag gaps instead.
When done: `npm run test:autonomy` (must pass), `npm run tap` again, and one git commit.
```

Your phone gets the same block from the **Sunday Tap** task at 10am ET, so you never
have to find this file.

### 2 · Schedule the week (10 minutes) — while it runs

Double-click **`READY-TO-POST/index.html`**. Every post there passes all seven gates,
carries real brief copy, and is already slotted two a week: save-worthy posts first, pillars
alternated, near-duplicates kept six weeks apart. The **NOW** section is the next 28 days.

**Fastest:** paste `docs/META-SCHEDULING-AGENT.md` to a Claude agent with Claude in Chrome.
It schedules the next 28 days of posts in Meta Business Suite (Instagram only, Tue 3:00 PM /
Thu 12:30 PM ET) and reports back. Run it every 3-4 weeks.

By hand, for each post:
1. **business.facebook.com** → Create post → Instagram only → drag in its slides **in order** →
   paste the caption (Copy button) → Schedule for the date shown. Business Suite reaches ~29 days
   ahead and no longer takes alt text on scheduled posts.
   *(Or the Instagram app: new post → Advanced settings → alt text + Schedule. Up to 75 days ahead.)*
2. **TikTok** goes out from your phone on the same day: the folder's `tiktok/` images plus
   `tiktok.txt`, with a trending sound picked in-app (TikTok's web scheduler skips photo posts).

Then mark what you scheduled in **one command**. It marks only the NOW posts (next 28 days),
on their saved dates, never the later ones:

```bash
node tools/log-post.mjs --scheduled-all          # or: --scheduled 9,58,1
```

Scheduling four weeks in one sitting is how posts keep going out on weeks you don't sit
down at all. The page also shows how many days the oldest post has
been waiting — that number does not reset when the page regenerates, so a stalled queue
stays visible instead of looking fresh every time you open it.

A post marked **⚠ CHECK-FIRST** has a big number the engine couldn't trace to a source.
Open its `CHECK-FIRST.txt`. If you can't confirm the citation in a minute, skip it.

### 3 · Log numbers that are due (3 minutes)

The tap lists which posts are due, each one a week after it went live, never sooner.
**Fastest:** paste `docs/META-INSIGHTS-AGENT.md` to a Claude agent with Claude in Chrome. It
only reads Insights and prints one line per post for `private/results.csv`. Or send Claude a
screenshot of each post's insights. Then:

```bash
npm run loop
```

It logs what changed in `private/LESSONS.md` and names the next post. **"Can't tell" is a
normal answer**, and it means change nothing because of these numbers.

A missing number is left blank, never guessed. Column guide: `docs/CLOSING-THE-LOOP.md`.

### 4 · Read the tap's last lines (1 minute)

If it asks you something, answer it now. Don't let it carry silently to next week.

---

## First Sunday of the month (+25 minutes)

The tap prints this reminder itself. Open the month's posts side by side and ask:

- Does this look like **one account**? The gates can't answer that.
- Did any **angle** or **format** win in `npm run loop`? "Can't tell" counts as no.
- Anything underperform three posts running? The loop will say `RETIRE_FORMAT`.
- Does the latest **📡 Trend Radar** section contradict an angle in `gtm.json`?
- Would **you** follow this account? If not, what's missing?

---

## One-time setup (do once, then never again)

- **The fond account (`fond._.appboss`) must be a Professional account** (Settings → Account type → Creator or
  Business; free). Personal accounts can't schedule and have no Insights, so steps 2
  and 3 both depend on it.
- If Business Suite asks you to link a Facebook Page, you can skip it and schedule in
  the Instagram app instead — same result.
- `npx playwright install chromium` once, so Claude Code can render on your Mac.

---

## When something looks wrong

| The tap says | It means |
|---|---|
| `FIX_SPEC` | A post renders fine but its spec is malformed (e.g. empty diagram panels). Machine job — Claude Code handles it in step 1. |
| `HOLD` | Six or more posts are ready and unscheduled. The machine stops building until you schedule. That's deliberate. |
| `REFRESH_SCHEDULE` | Planned dates have passed, so the daily run has stopped. Run `npm run tap`, then check the "weekly tap" workflow on GitHub is enabled: GitHub switches it off after 60 quiet days in a public repo. |
| `APPLY_LESSON` | A test finished. Do what it says, then mark it `done` in `state/experiments.json`. |
| `HARVEST` | New-idea fuel is stale. Friday's Trend Radar posts a JSON block in Notion; paste it into `state/freshness.json`. |
| `REQUEST_BRIEFS` | Copy exists outside this folder. `specs/COVERAGE.md` names the six files. Copy them into `briefs/` once. |
| A gate started failing | Claude Code must say whether the **gate got stricter** or the **output got worse** before touching either. |

**A week where the machine correctly did nothing is fine. A week where nothing moved
and nobody noticed is the only real failure.** The Sunday slot exists to prevent that.
