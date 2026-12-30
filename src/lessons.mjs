// lessons.mjs -- turns results into sentences, and remembers when one of them changes.
//
// deriveLessons() is pure: numbers in, statements out, each with a verdict and what to do.
// recordLessons() appends only when a verdict CHANGES, so lessons.jsonl reads as a history
// of what was learned rather than a log of how often someone ran the command.
import fs from 'node:fs';
import path from 'node:path';
import { PRIVATE_DIR } from './results.mjs';
import { compare, pool, rankLuck, MAX_LUCK, MIN_SIDE_EXPOSURE } from './evidence.mjs';
import { scoredRows } from './learn.mjs';
import { judgeExperiment } from './experiment.mjs';

const NAMES = { instagram: 'Instagram', tiktok: 'TikTok' };
const UNIT = { instagram: 'reach', tiktok: 'views' };
/** How many of the newest posts make up "lately". */
export const RECENT = 4;
const mean = (xs) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);

/** [{ key, verdict, lesson, then }] -- verdict is what gets compared between runs. */
export function deriveLessons(performance, { specFor = () => null, gtm, experiments = [] }) {
  const out = [];
  for (const platform of Object.keys(NAMES)) {
    const rows = scoredRows(performance, specFor, gtm, platform);
    if (!rows.length) continue;
    const name = NAMES[platform], total = pool(rows);

    // Is anyone seeing the posts at all? This comes first because it caps everything below it.
    const dated = rows.filter((r) => r.publishedAt).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt)).map((r) => r.exposure);
    const late = dated.slice(-RECENT), early = dated.slice(0, -RECENT);
    const lately = mean(late.length ? late : rows.map((r) => r.exposure));
    if (early.length >= RECENT) {
      const moved = rankLuck(late, early) <= MAX_LUCK, down = mean(late) < mean(early);
      out.push({ key: `${platform}:audience`, verdict: moved ? (down ? 'shrinking' : 'growing') : 'cant-tell',
        lesson: moved
          ? `${name} posts average ${mean(late)} ${UNIT[platform]} lately, ${down ? 'down' : 'up'} from ${mean(early)}.`
          : `${name} posts average ${mean(late)} ${UNIT[platform]} lately and ${mean(early)} before. That could be chance.`,
        then: moved && down ? 'Fix who sees the posts before judging what is in them.' : '' });
    }

    // Does any pillar, format or angle stand out?
    const found = [];
    for (const kind of ['pillar', 'format', 'angle']) {
      for (const value of [...new Set(rows.map((r) => r[kind]))].filter((v) => v !== '(unknown)').sort()) {
        const c = compare(rows.filter((r) => r[kind] === value), rows.filter((r) => r[kind] !== value));
        if (c.verdict !== 'cant-tell') found.push({ kind, value, ...c });
      }
    }
    for (const f of found) {
      out.push({ key: `${platform}:${f.kind}:${f.value}`, verdict: f.verdict,
        lesson: `On ${name}, ${f.kind} "${f.value}" does ${f.verdict} than the rest: ${f.side.actions} saves plus shares from ${f.side.exposure} ${UNIT[platform]}, against ${f.rest.actions} from ${f.rest.exposure}.`,
        then: f.verdict === 'better' ? `Post more of ${f.kind} "${f.value}".` : `Change or drop ${f.kind} "${f.value}".` });
    }
    if (!found.length) {
      const need = Math.max(3, Math.ceil(MIN_SIDE_EXPOSURE / Math.max(1, lately)));
      out.push({ key: `${platform}:content`, verdict: 'cant-tell',
        lesson: `Can't tell what works on ${name} yet. ${total.posts} posts got ${total.actions} saves plus shares from ${total.exposure} total ${UNIT[platform]}, and no topic, format or angle stands out from chance.`,
        then: `At about ${lately} ${UNIT[platform]} a post, comparing two ideas takes roughly ${need} posts of each. Do not drop or repeat anything because of these numbers.` });
    } else out.push({ key: `${platform}:content`, verdict: 'found', lesson: `Something stands out on ${name}.`, then: '' });
  }

  for (const exp of experiments.filter((e) => e.status !== 'proposed')) {
    const j = judgeExperiment(exp, performance);
    if (['not-started', 'collecting'].includes(j.verdict)) continue;
    out.push({ key: `experiment:${exp.id}`, verdict: j.verdict, lesson: `${exp.question} ${{ win: 'Yes', 'no-win': 'Not enough to matter', neither: 'Neither side worked', 'cant-tell': "Can't tell" }[j.verdict]}: ${j.why}`, then: exp.then[j.verdict] });
  }

  return out;
}

const logFile = (dir) => path.join(dir, 'lessons.jsonl');

export function readLessons(dir = PRIVATE_DIR) {
  try { return fs.readFileSync(logFile(dir), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}

/** Append what changed. Returns the new entries; [] means the numbers taught nothing new. */
export function recordLessons(lessons, { dir = PRIVATE_DIR, today }) {
  const log = readLessons(dir);
  const last = new Map(log.map((l) => [l.key, l]));
  const now = new Map(lessons.map((l) => [l.key, l]));
  const fresh = lessons.filter((l) => last.get(l.key)?.verdict !== l.verdict).map((l) => ({ date: today, ...l }));
  // An answer that no longer holds has to be taken back, or the old lesson stands forever.
  for (const [key, old] of last) {
    if (!now.has(key) && old.verdict !== 'withdrawn') fresh.push({ date: today, key, verdict: 'withdrawn', lesson: `No longer holds: ${old.lesson}`, then: '' });
  }
  if (!fresh.length) return [];
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(logFile(dir), fresh.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const entries = [...log, ...fresh].reverse();
  fs.writeFileSync(path.join(dir, 'LESSONS.md'), ['# Lessons learned', '',
    'Newest first. Written by `npm run loop`; a line is added only when an answer changes.', '',
    ...entries.map((l) => `- **${l.date}** ${l.lesson}${l.then ? ` *Next:* ${l.then}` : ''}`), ''].join('\n'));
  return fresh;
}
