// loop.mjs -- npm run loop. Numbers in, lesson out, next post chosen.
//
//   1. read    private/results.csv over state/performance.json
//   2. judge   what the numbers can and can't support (src/evidence.mjs)
//   3. log     a lesson, only when an answer changed (private/LESSONS.md)
//   4. choose  the next post, and the one action npm run decide would take
//
// It never writes copy, renders or posts. The only files it touches are in private/.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './../src/tokens.mjs';
import { gtm } from './../src/gtm.mjs';
import { loadPerformance } from './../src/state.mjs';
import { decide } from './../src/decide.mjs';
import { loadSchedule } from './../src/schedule.mjs';
import { isScored, platformOf } from './../src/evidence.mjs';
import { loadExperiments, judgeExperiment } from './../src/experiment.mjs';
import { deriveLessons, recordLessons } from './../src/lessons.mjs';
import { PRIVATE_DIR, RESULTS_FILE } from './../src/results.mjs';

const readSpec = (n) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'specs', `post-${n}.json`), 'utf8')); } catch { return null; } };

/** A running test owns the next slot. Otherwise it is the first planned post that has not gone out. */
export function nextPost({ schedule, performance, experiments, specFor = readSpec }) {
  for (const exp of experiments.filter((e) => e.status === 'running')) {
    const j = judgeExperiment(exp, performance);
    if (j.nextSlot && ['not-started', 'collecting'].includes(j.verdict)) {
      return `${exp.platform}: slot ${j.nextSlot.slot} of "${exp.id}", ${j.nextSlot.topic}, opener ${j.nextSlot.arm} (${exp.arms[j.nextSlot.arm]}).`;
    }
  }
  const out = new Set(Object.values(performance.posts || {}).filter((r) => r.publishedAt).map((r) => String(r.post)));
  const [first] = Object.entries(schedule).filter(([k, e]) => e.status === 'planned' && !out.has(k))
    .sort((a, b) => a[1].date.localeCompare(b[1].date) || Number(a[0]) - Number(b[0]));
  return first ? `post-${first[0]}, ${specFor(first[0])?.title || 'untitled'}.` : 'nothing is queued.';
}

function main() {
  const say = (s = '') => console.log(s);
  let performance;
  try { performance = loadPerformance(); } catch (e) { console.error(`\n  ${e.message}\n`); process.exit(1); }
  const experiments = loadExperiments();
  const rows = Object.values(performance.posts || {});
  const today = new Date().toISOString().slice(0, 10);

  say(`\n  1. READ     ${rows.length} post(s), ${rows.filter(isScored).length} with settled numbers.`);
  if (!fs.existsSync(RESULTS_FILE)) say(`              No ${path.relative(ROOT, RESULTS_FILE)} yet. Copy docs/results-template.csv there to start.`);
  for (const r of rows.filter((x) => x.publishedAt && x.publishedAt <= today && !isScored(x))) say(`              waiting on numbers: ${r.post ? `post-${r.post}` : r.title}, ${platformOf(r)}, ${r.publishedAt}`);

  const lessons = deriveLessons(performance, { specFor: readSpec, gtm, experiments });
  say('\n  2. JUDGE');
  if (!lessons.length) say('     Nothing measured, so nothing learned.');
  for (const l of lessons) if (l.verdict !== 'found') say(`     ${l.lesson}${l.then ? `\n       -> ${l.then}` : ''}`);
  for (const e of experiments.filter((x) => x.status !== 'done')) {
    const j = judgeExperiment(e, performance);
    say(`     Test "${e.id}" (${e.status}): ${e.status === 'proposed' ? 'waiting for a yes, so it holds no slots.' : `${j.verdict}, ${j.why}`}`);
  }

  const fresh = recordLessons(lessons, { today });
  say(`\n  3. LOG      ${fresh.length ? `${fresh.length} new line(s) in ${path.join(path.relative(ROOT, PRIVATE_DIR) || '.', 'LESSONS.md')}` : 'no answer changed, nothing logged.'}`);

  const d = decide({ perf: performance, experiments });
  say(`\n  4. NEXT     post: ${nextPost({ schedule: loadSchedule(path.join(ROOT, 'state', 'schedule.json')).posts, performance, experiments })}`);
  say(`              do:   ${d.action}. ${d.why}\n                    ${d.what}\n`);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
