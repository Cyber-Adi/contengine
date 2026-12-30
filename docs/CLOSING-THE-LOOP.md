# Closing the loop

Post, read the numbers, log the lesson, pick the next post. One command does the last three:

```bash
npm run loop
```

It reads `private/results.csv`, says what the numbers can and can't support, adds a line to
`private/LESSONS.md` when an answer changes, and names the next post. It never writes copy,
renders or posts.

## Getting numbers in

One line per post per platform, a week after it went out. Start from
`docs/results-template.csv`; column order doesn't matter and unused columns can go.

| Column | What goes in it |
|---|---|
| `date`, `platform` | Required. `YYYY-MM-DD`; `instagram` or `tiktok` |
| `read` | The day you read the numbers. Before day 7 they are kept but not scored |
| `post` | The `specs/post-N.json` number. Leave blank if there is no spec and give a `topic` |
| `topic`, `format`, `pillar`, `angle` | For posts with no spec. With a spec, pillar and angle come from the spec |
| `reach` | Instagram's "Accounts reached". Instagram is scored on this |
| `views` | TikTok is scored on this. On Instagram it is only kept |
| `saves`, `shares`, `follows`, `likes`, `comments`, `profile` | Whole numbers. Blank means "not shown", never 0 |
| `experiment`, `slot` | Only for posts in a test, matching `state/experiments.json` |

To correct a number, edit its line. A bad cell rejects the file and names the line.

**Ways to read them.** All end in the same CSV.

1. **Claude in Chrome on Meta Business Suite** (`docs/META-INSIGHTS-AGENT.md`). No new account.
   Needs the computer on and signed in. This is the default for Instagram.
2. **Screenshots of each post's insights, sent to Claude in chat.** Works from a phone. The
   fallback for Instagram, and the default for TikTok photo posts.
3. **Metricool's free plan, through its Claude connector.** Reads Instagram with no computer
   on. It needs a new account whose terms ask for a legal adult, the connector can also
   schedule posts, and it does not report saves for TikTok photo posts.

## Why the numbers are private

This repo is public and Insights numbers are not. `private/` is git-ignored. For a cloud run,
point `FOND_PRIVATE_DIR` at a folder that outlives the container. Publish dates are public
already, so still log those with `tools/log-post.mjs N --published --date`, or the daily
GitHub run will queue the post again. That run can't see `private/`, so results never
re-order its queue; only a local `npm run tap` applies them.

If the repo becomes private, delete the `private/` line from `.gitignore` and commit the file.

## "Can't tell" is a real answer

`src/evidence.mjs` compares a pillar, format or angle against everything else, and only calls
it better or worse when all of these hold:

- at least 3 posts, and 600 reach (or TikTok views), on each side
- at least 10 saves plus shares between them
- the gap is unlikely to be luck, both on the totals and post by post

In practice that takes about ten posts. The old rule needed three, and in simulation it
retired one of three identical formats 27 to 45% of the time. The new one is wrong under 10%
of the time. The cost: a format has to be bad for longer before `RETIRE_FORMAT` fires.

## Running a test

`state/experiments.json` holds the question, the slots and the pass mark, written before any
post goes out. `src/experiment.mjs` only applies them.

- `proposed` holds no slots. Set it to `running` once Adi says yes, and `npm run loop` names
  the next slot.
- When it finishes, `npm run decide` says `APPLY_LESSON`. Act on it, then set it to `done`.
- Don't change the rules of a running test. Write a new one.
