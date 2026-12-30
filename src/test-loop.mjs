// test-loop.mjs: the results -> judge -> lesson -> next post path. Every number is made up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compare, luck, rankLuck, isSettled } from './evidence.mjs';
import { parseResults, rowKey } from './results.mjs';
import { judgeExperiment, loadExperiments } from './experiment.mjs';
import { deriveLessons, recordLessons, readLessons } from './lessons.mjs';
import { performanceSignal, decide } from './decide.mjs';
import { nextPost } from '../tools/loop.mjs';
import { gtm } from './gtm.mjs';

let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const throws = (fn, re) => { try { fn(); } catch (e) { assert(re.test(e.message), `wrong error: ${e.message}`); return; } throw new Error('did not throw'); };
const side = (n, exposure, actions) => Array.from({ length: n }, () => ({ exposure, actions }));

console.log('\nEVIDENCE');
test('exact tests agree with hand-worked values', () => {
  assert(Math.abs(luck(0, 10, 0.5) - 2 / 1024) < 1e-9, 'binomial');
  assert(Math.abs(rankLuck([1, 2, 3], [4, 5, 6, 7, 8, 9, 10]) - 2 / 120) < 1e-9, 'rank sum');
  assert(rankLuck([1, 1, 1], [1, 1, 1, 1]) === 1, 'all ties say nothing');
});
test("one share on a post 40 people saw can't make a winner", () => {
  const rows = [...side(3, 30, 0), { exposure: 40, actions: 1 }];
  assert(compare(rows, side(7, 150, 0)).verdict === 'cant-tell', 'thin data must not decide');
});
test('one viral post is not a trend', () => {
  const c = compare([{ exposure: 5000, actions: 400 }, ...side(3, 300, 3)], side(8, 300, 3));
  assert(c.verdict === 'cant-tell', JSON.stringify(c));
});
test('a real difference is still found, both ways', () => {
  const good = side(4, 600, 24), rest = side(8, 600, 6);
  assert(compare(good, rest).verdict === 'better' && compare(rest, good).verdict === 'worse', 'missed an obvious gap');
});
test('identical formats are called different less than 1 time in 10', () => {
  let s = 7;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const norm = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
  for (const reach of [30, 300]) {
    let wrong = 0;
    for (let trial = 0; trial < 300; trial++) {
      const groups = [0, 1, 2].map(() => [0, 1, 2, 3].map(() => {
        const exposure = Math.max(5, Math.round(reach * Math.exp(0.4 * norm())));
        const rate = 0.015 * Math.exp(0.7 * norm() - 0.245); // posts of one format still vary a lot
        let actions = 0;
        for (let i = 0; i < exposure; i++) if (rnd() < rate) actions++;
        return { exposure, actions };
      }));
      if (groups.some((g, i) => compare(g, groups.filter((_, j) => j !== i).flat()).verdict !== 'cant-tell')) wrong++;
    }
    assert(wrong / 300 < 0.1, `reach ${reach}: ${wrong} of 300`);
  }
});
test('numbers read before day 7 are kept but not scored', () => {
  assert(!isSettled({ publishedAt: '2026-01-01', readAt: '2026-01-05' }) && isSettled({ publishedAt: '2026-01-01', readAt: '2026-01-08' }), 'settling');
});

console.log('\nRESULTS FILE');
const HEAD = 'date,read,platform,post,topic,format,reach,views,shares,saves\n';
test('one post on two platforms makes two rows', () => {
  const r = parseResults(`${HEAD}2026-01-01,2026-01-09,instagram,7,,,100,120,1,2\n2026-01-01,2026-01-09,tiktok,7,,,,900,3,4\n`);
  assert(r['7'].reach === 100 && r['7@tiktok'].views === 900 && r['7@tiktok'].sends === 3, JSON.stringify(r));
});
test('a post with no spec is accepted, and a blank cell is absent, not zero', () => {
  const r = parseResults(`${HEAD}2026-01-01,,instagram,,"Eggs, ""fresh"" or not",,40,,,\n`);
  const [k, row] = Object.entries(r)[0];
  assert(k === rowKey(row) && row.title === 'Eggs, "fresh" or not' && !('saves' in row) && row.post === undefined, JSON.stringify(r));
});
test('a bad cell rejects the file and names the line', () => {
  throws(() => parseResults(`${HEAD}2026-01-01,,instagram,7,,,1.2K,,,\n`), /line 2: reach/);
  throws(() => parseResults(`${HEAD}2026-02-30,,instagram,7,,,1,,,\n`), /line 2: date/);
  throws(() => parseResults(`${HEAD}2026-01-01,,instgram,7,,,1,,,\n`), /line 2: platform/);
  throws(() => parseResults(`${HEAD}2026-01-01,,instagram,7,,,1,,,\n2026-01-02,,instagram,7,,,1,,,\n`), /line 3: second line/);
  throws(() => parseResults('date,platform,reachh\n'), /unknown column/);
});
test('the committed template parses', () => {
  parseResults(fs.readFileSync(new URL('../docs/results-template.csv', import.meta.url), 'utf8'));
});

console.log('\nTESTS (A/B)');
const exp = { ...loadExperiments().find((e) => e.id === 'opener-tip-vs-moment'), status: 'running' };
const run = (cells) => ({ posts: Object.fromEntries(cells.map(([views, saves, sends, follows = 0], i) => [`x${i}`,
  { platform: 'tiktok', experiment: exp.id, slot: i + 1, publishedAt: '2026-01-01', readAt: '2026-01-08', views, saves, sends, follows }])) });
// slots 1 4 6 are A (control), 2 3 5 are B
const v = (cells) => judgeExperiment(exp, run(cells)).verdict;
test('pass mark: twice the rate AND six more', () => {
  assert(v([[500, 3, 1], [500, 6, 3], [500, 7, 3], [500, 3, 1], [500, 6, 3], [500, 3, 1]]) === 'win', 'clear win');
  assert(v([[500, 5, 1], [500, 6, 1], [500, 7, 1], [500, 5, 1], [500, 6, 1], [500, 5, 1]]) === 'no-win', 'a small lead is not a win');
  assert(v([[1000, 1, 0], [500, 5, 0], [500, 1, 0], [1000, 1, 0], [500, 1, 0], [1000, 0, 0]]) !== 'win', 'double the rate with too few extra is not a win');
});
test('too few views is can\'t tell, and stops the test after four', () => {
  const j = judgeExperiment(exp, run([[90, 1, 0], [80, 2, 0], [150, 0, 0], [120, 0, 0]]));
  assert(j.verdict === 'cant-tell' && /Stop here/.test(j.why), JSON.stringify(j));
  assert(v([[250, 0, 0], [900, 9, 0], [900, 9, 0], [100, 0, 0], [900, 9, 0], [200, 0, 0]]) === 'cant-tell', 'side A under 600 views');
});
test('plenty of views and nobody cares is an answer, not can\'t tell', () => {
  const dead = [[800, 1, 0], [800, 0, 1], [800, 1, 0], [800, 0, 0], [800, 1, 0], [800, 0, 1]];
  assert(v(dead) === 'neither', 'neither');
  assert(v(dead.map((c, i) => (i ? c : [...c, 2]))) !== 'neither', 'a follow keeps carousels alive');
});
test('Instagram copies of the test never decide it', () => {
  const p = run([[500, 3, 1]]);
  p.posts.ig = { ...p.posts.x0, platform: 'instagram', slot: 2, reach: 900 };
  assert(judgeExperiment(exp, p).read === 1, 'only TikTok counts');
});

console.log('\nLOOP');
const ig = (n, reach, saves, date, format = 'f') => [n, { post: n, platform: 'instagram', reach, saves, sends: 0, publishedAt: date, format }];
const thin = { posts: Object.fromEntries([...Array.from({ length: 7 }, (_, i) => ig(100 + i, 150 + i, i === 2 ? 1 : 0, `2026-01-0${i + 1}`)), ...Array.from({ length: 4 }, (_, i) => ig(200 + i, 30 + i, i ? 0 : 1, `2026-03-0${i + 1}`, 'g'))]) };
const noSpec = () => null;
test('thin real-looking numbers: reach fell, content can\'t be judged, nothing is favoured', () => {
  const l = deriveLessons(thin, { specFor: noSpec, gtm });
  assert(l.find((x) => x.key === 'instagram:audience').verdict === 'shrinking', JSON.stringify(l));
  assert(l.find((x) => x.key === 'instagram:content').verdict === 'cant-tell', JSON.stringify(l));
  const s = performanceSignal(thin, { specFor: noSpec });
  assert(s.ready && !s.clear && !s.best.length && !s.retire.length, JSON.stringify(s));
});
test('a lesson is logged once, again when it changes, and withdrawn when it stops holding', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fond-loop-'));
  const l = (verdict) => [{ key: 'k', verdict, lesson: verdict, then: '' }];
  assert(recordLessons(l('cant-tell'), { dir, today: '2026-01-01' }).length === 1, 'first');
  assert(recordLessons(l('cant-tell'), { dir, today: '2026-01-02' }).length === 0, 'unchanged');
  assert(recordLessons(l('better'), { dir, today: '2026-01-03' }).length === 1, 'changed');
  assert(recordLessons([], { dir, today: '2026-01-04' })[0].verdict === 'withdrawn', 'withdrawn');
  assert(recordLessons([], { dir, today: '2026-01-05' }).length === 0 && readLessons(dir).length === 3, 'log length');
  fs.rmSync(dir, { recursive: true });
});
test('a running test owns the next slot; a proposed one does not; a posted one leaves the queue', () => {
  const schedule = { 7: { date: '2026-01-06', status: 'planned' }, 8: { date: '2026-01-08', status: 'planned' } };
  const base = { schedule, performance: { posts: {} }, specFor: () => ({ title: 'T' }) };
  assert(/slot 1/.test(nextPost({ ...base, experiments: [exp] })), 'running');
  assert(/post-7/.test(nextPost({ ...base, experiments: [{ ...exp, status: 'proposed' }] })), 'proposed');
  assert(/post-8/.test(nextPost({ ...base, experiments: [], performance: { posts: { 7: { post: 7, publishedAt: '2026-01-06' } } } })), 'posted');
});
test('passed dates ask for a refresh, and a finished test asks to be acted on', () => {
  const ledger = { posts: { 5: { post: 5, stage: 'approved', provenance: 'brief' } } };
  const d = decide({ ledger, perf: { posts: {} }, fresh: { items: [] }, schedule: { 5: { date: '2026-10-13', status: 'planned' } }, today: new Date('2026-12-30T12:00:00Z'), experiments: [] });
  assert(d.action === 'REFRESH_SCHEDULE', d.action);
  const done = decide({ ledger: { posts: {} }, perf: run([[90, 1, 0], [80, 2, 0], [150, 0, 0], [120, 0, 0]]), fresh: { items: [] }, schedule: {}, experiments: [exp] });
  assert(done.action === 'APPLY_LESSON', done.action);
});

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
