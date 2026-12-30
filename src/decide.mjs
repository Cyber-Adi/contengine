// decide.mjs — THE DECISION LOOP.
//
// This is the file that makes the system an agent rather than an automation.
//
// The old pipeline was a chain: every Sunday research ran, every Wednesday a
// script was written, and neither step ever asked whether that was the useful
// thing to do that week. It could not ask, because no step could see the whole
// board. So it produced scripts for six weeks while the queue of undesigned
// scripts grew, and every weekly log correctly named rendering as the bottleneck
// before adding to the pile anyway.
//
// A loop inverts the default. It reads the whole board, finds the BINDING
// CONSTRAINT, and does only that. The single most consequential rule here:
//
//     SCRIPTING IS THE LOWEST PRIORITY ACTION, NOT THE HIGHEST.
//
// Writing new copy is what this operation does when it has nothing better to do,
// and for six weeks it had many better things to do. Everything below is in
// service of that inversion.
import { loadLedger, loadPerformance, loadFreshness, reconcile, census, atStage, logDecision, isPublishable } from './state.mjs';
import { gtm } from './gtm.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './tokens.mjs';
import { validateSpec } from './validate.mjs';
import { compare, exposureOf, actionsOf, isScored, platformOf } from './evidence.mjs';
import { loadExperiments, judgeExperiment } from './experiment.mjs';

/** A post can pass all six image gates and still be schema-invalid (post-31 shipped
 *  empty split-compare panels exactly this way). "Publishable" must mean both. */
const specIsValid = (n) => {
  try { validateSpec(JSON.parse(fs.readFileSync(path.join(ROOT, 'specs', `post-${n}.json`), 'utf8'))); return true; }
  catch (e) { return e.code === 'ENOENT'; }   // no spec file (synthetic ledgers in tests): do not penalise
};

/** Above this many approved-but-unpublished posts, generating more copy is forbidden. */
export const DRAIN_CEILING = 12;

/** Read a post's spec; null when absent or unreadable (synthetic ledgers). */
const readSpec = (n) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'specs', `post-${n}.json`), 'utf8')); } catch { return null; }
};

/**
 * A post's format: the spec's declared `format` field if present, else the
 * most common layout across its slides EXCLUDING cta-card (the closer is on
 * every post, so counting it or slide 1 alone says nothing about the body).
 * Ties go to the layout seen first. Falls back to the row, then 'unspecified'.
 */
export function formatOf(row, spec) {
  if (spec && typeof spec.format === 'string' && spec.format) return spec.format;
  const counts = new Map();
  for (const s of (spec && spec.slides) || []) {
    if (s && s.layout && s.layout !== 'cta-card') counts.set(s.layout, (counts.get(s.layout) || 0) + 1);
  }
  let best = null;
  for (const [layout, n] of counts) if (!best || n > best[1]) best = [layout, n];
  return best ? best[0] : (row.format || row.archetype || 'unspecified');
}

const med = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Score published posts against the account median and apply the GTM kill
 * criterion. This is the feedback edge of the loop.
 *
 * SCORE = savesPerReach + sendWeight * sendsPerReach. A post missing reach or
 * saves is UNSCORED: absent data is not a miss, so it neither counts toward
 * nor breaks a run of misses. Missing sends count as zero. Swipe-through to
 * slide 3 is optional (per-slide reach is unconfirmed in Instagram Insights)
 * and never enters the score.
 *
 * Three scored posts is the floor, not the bar. `best` and `retire` also have to pass
 * src/evidence.mjs; when nothing does, `clear` is false and the honest answer is
 * "can't tell". This makes retiring a format HARDER than it was, on purpose: at small
 * reach the old rule fired on luck.
 */
export function performanceSignal(perf = loadPerformance(), { specFor = readSpec } = {}) {
  const all = Object.values(perf.posts || {}).filter((p) => platformOf(p) === 'instagram');
  const w = gtm.organicMetrics.sendWeight;
  const scoredRows = all
    .filter(isScored)
    .map((p) => {
      const savesPerReach = p.saves / p.reach;
      const sendsPerReach = (Number.isFinite(p.sends) ? p.sends : 0) / p.reach;
      const spec = p.post ? specFor(p.post) : null;
      return { ...p, savesPerReach, sendsPerReach, score: savesPerReach + w * sendsPerReach,
        exposure: exposureOf(p), actions: actionsOf(p),
        format: formatOf(p, spec), angle: (spec && spec.gtmAngle) || p.angle, pillar: (spec && spec.pillar) || p.pillar };
    });
  const unscored = all.length - scoredRows.length;
  if (scoredRows.length < 3) {
    return { ready: false, clear: false, n: scoredRows.length, unscored,
      note: `${scoredRows.length} scored post(s)${unscored ? `, ${unscored} unscored (missing reach or saves)` : ''}. Need 3 before any claim about what works is anything but a guess.` };
  }
  const scored = scoredRows.slice().sort((a, b) => b.score - a.score);
  const median = med(scored.map((p) => p.score));

  // Kill criterion: a format underperforming 3 scored posts running.
  //
  // The comparator is the LEAVE-ONE-FORMAT-OUT median, not the global one. A
  // fixture caught why: when the tiring format is most of the sample it drags
  // the global median into its own band, so it scores "above median" and the
  // criterion never fires. Comparing a format against the rest of the account
  // is immune to the thing it is judging.
  const byFormat = {};
  for (const p of scoredRows.slice().sort((a, b) => (a.publishedAt || '').localeCompare(b.publishedAt || ''))) {
    (byFormat[p.format] ||= []).push(p);
  }
  const need = gtm.organicMetrics.killCriterion.consecutiveMisses;
  const retire = Object.entries(byFormat)
    .filter(([f, posts]) => {
      const others = scoredRows.filter((p) => p.format !== f).map((p) => p.score);
      const baseline = others.length ? med(others) : median;
      const misses = posts.map((p) => p.score < baseline);
      return misses.length >= need && misses.slice(-need).every(Boolean)
        && compare(posts, scoredRows.filter((p) => p.format !== f)).verdict === 'worse';
    })
    .map(([f]) => f);

  // What clearly beats the rest, if anything does. One post never can (see MIN_SIDE_POSTS).
  const best = ['pillar', 'format', 'angle'].flatMap((kind) =>
    [...new Set(scoredRows.map((p) => p[kind]).filter(Boolean))].sort()
      .map((name) => ({ kind, name, ...compare(scoredRows.filter((p) => p[kind] === name), scoredRows.filter((p) => p[kind] !== name)) }))
      .filter((c) => c.verdict === 'better'));
  const clear = best.length > 0 || retire.length > 0;

  const brief = (p) => ({ post: p.post, score: Number(p.score.toFixed(4)), savesPerReach: Number(p.savesPerReach.toFixed(4)),
    sendsPerReach: Number(p.sendsPerReach.toFixed(4)), angle: p.angle, format: p.format });
  return {
    ready: true, clear, n: scored.length, unscored, best,
    note: clear ? `${scored.length} posts scored, and at least one difference is too big to be luck.`
      : `${scored.length} posts scored, reaching ${scored.reduce((a, p) => a + p.exposure, 0)} people for ${scored.reduce((a, p) => a + p.actions, 0)} saves plus sends. Can't tell what works: no difference is big enough to rule out luck.`, median: Number(median.toFixed(4)),
    top: scored.slice(0, 3).map(brief),
    bottom: scored.slice(-3).map(brief),
    retire,
  };
}

/**
 * The ordered constraint ladder. Each rung returns an action only when its
 * condition holds, so the first hit is by definition the binding constraint.
 * Rungs are cheap-to-expensive and drain-before-fill, in that order.
 */
/** Ready-but-unscheduled posts above this is the old queue failure one stage later. */
export const READY_CEILING = 6;
/** Days after go-live before a post's numbers mean anything. */
export const MEASURE_LAG_DAYS = 7;
/** Posts planned inside this many days must be scheduled in Meta Business Suite. */
export const SCHEDULE_WINDOW_DAYS = 28;

/** state/schedule.json: post -> {date, time, status: planned|scheduled|published}. Absent is fine. */
export function loadSchedule() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'schedule.json'), 'utf8'));
    return j && typeof j === 'object' ? (j.posts && typeof j.posts === 'object' ? j.posts : j) : {};
  } catch { return {}; }
}

/**
 * machineOnly: skip rungs that only a human can act on (PUBLISH, MEASURE,
 * REQUEST_BRIEFS). The weekly Claude Code run asks for the next MACHINE action;
 * if it got "PUBLISH" it would do nothing useful and the drain would stall. The
 * tap lists human actions separately under YOUR PART.
 */
export function decide({ ledger = reconcile(loadLedger()), perf = loadPerformance(), fresh = loadFreshness(), machineOnly = false, today = new Date(), schedule = loadSchedule(), specFor, experiments = loadExperiments() } = {}) {
  const c = census(ledger);
  const signal = performanceSignal(perf, specFor ? { specFor } : undefined);
  const undrained = c.approved + c.rendered;

  const act = (id, why, what, blocked = false) => ({ action: id, why, what, blocked, census: c, signal });

  // 1 - Something is rendered but failing its gates. Broken output beats new output.
  const failing = atStage('rendered', ledger).filter((p) => p.qaVerdict && p.qaVerdict !== 'PASS');
  if (failing.length) {
    return act('FIX_QA',
      `${failing.length} post(s) rendered but not passing all six gates. A failing render is worse than no render because it looks finished.`,
      `Run ./run.sh on post(s) ${failing.map((p) => p.post).join(', ')}, read out/post-N/qa-report.json, and fix. State for each failure whether THE GATE GOT STRICTER OR THE OUTPUT GOT WORSE before changing either.`);
  }

  // 2 - Approved and unpublished. This is the whole reason the repo exists.
  //
  // But "approved" is not "publishable". A post whose provenance is still
  // reconstructed-fixture passes every gate and is NOT the real brief copy - it was
  // assembled to exercise the pipeline. Counting those as ready to post is how a
  // fixture ends up on the account. tools/export-post.mjs refuses them; the ladder
  // has to know it too, or it will keep sending you to publish something it cannot
  // export. Found by the exporter refusing what the ladder had just recommended.
  const approved = atStage('approved', ledger);
  const fixtures = approved.filter((p) => p.provenance === 'reconstructed-fixture');
  const publishable = approved.filter((p) => isPublishable(p) && specIsValid(p.post));
  const invalidApproved = approved.filter((p) => isPublishable(p) && !specIsValid(p.post));
  if (invalidApproved.length > 0) {
    return act('FIX_SPEC',
      `${invalidApproved.length} post(s) render and pass every image gate but fail the schema (${invalidApproved.map((p) => p.post).join(', ')}) — usually a layout missing the content it draws, like empty split-compare panels.`,
      `Run node src/validate.mjs on each, restore the missing content VERBATIM from its brief, re-render. If the brief has no content for that panel, change the layout rather than writing copy.`);
  }
  // Scheduling is the human bottleneck, and it must not stall the machine.
  const statusOf = (n) => (schedule[String(n)] || {}).status;
  const horizon = new Date(today.getTime() + SCHEDULE_WINDOW_DAYS * 864e5).toISOString().slice(0, 10);
  const toSchedule = publishable.filter((p) => {
    const e = schedule[String(p.post)];
    return e && e.status === 'planned' && e.date && e.date <= horizon;
  });
  // HOLD gates only copy-generating rungs (BUILD_SPECS, REQUEST_BRIEFS, GENERATE),
  // never fixes, measuring, harvesting or retiring a format.
  const unscheduled = publishable.filter((p) => !['scheduled', 'published'].includes(statusOf(p.post)));
  const held = unscheduled.length >= READY_CEILING;
  const holdAct = () => act('HOLD',
    `${unscheduled.length} post(s) ready and unscheduled, at or above the ceiling of ${READY_CEILING}. Writing more copy is the six-week queue failure moved one stage later.`,
    'Write no new specs or briefs. Schedule the ready posts (docs/META-SCHEDULING-AGENT.md); fixes, measuring, harvesting and retiring formats still run.', true);
  // tools/ready.mjs moves passed dates forward every run, so a planned date in the past means
  // nothing has run. Asking Adi to schedule for dates that have gone hid exactly that.
  const todayIso = today.toISOString().slice(0, 10);
  const passed = toSchedule.filter((p) => schedule[String(p.post)].date < todayIso);
  if (!machineOnly && passed.length > 0) {
    return act('REFRESH_SCHEDULE',
      `${passed.length} planned post(s) have dates that already passed, so the schedule has not been refreshed. The daily GitHub run may be switched off.`,
      'Run npm run tap: it moves passed dates onto the next free slots. Then check the "weekly tap" workflow on GitHub is still enabled.');
  }
  if (!machineOnly && toSchedule.length > 0) {
    return act('SCHEDULE',
      `${toSchedule.length} post(s) pass every gate and are planned inside the next ${SCHEDULE_WINDOW_DAYS} days but are not scheduled in Meta Business Suite (${toSchedule.map((p) => `post-${p.post} ${schedule[String(p.post)].date}`).join(', ')}).`,
      'Run the Meta scheduling agent: paste docs/META-SCHEDULING-AGENT.md into Claude in Chrome, then run the node tools/log-post.mjs N --published --date lines it prints.');
  }
  if (!machineOnly && publishable.length > 0) {
    return act('PUBLISH',
      `${publishable.length} post(s) pass every gate, carry real brief copy, and are not live. This is the exact boundary where the old pipeline terminated.`,
      `node tools/export-post.mjs ${publishable[0].post} -> out/post-${publishable[0].post}/PUBLISH/, then post to @getfond. Manual is fine and manual is the point: the cadence has to hold for a month before automating it is anything but debugging an API instead of posting. Record the date with tools/log-post.mjs N --published --date the same day.`);
  }

  if (fixtures.length > 0 && c.spec === 0 && c.scripted === 0) {
    return act('REPLACE_FIXTURE',
      `The only gate-passing post(s) (${fixtures.map((p) => p.post).join(', ')}) still carry reconstructed copy, not the real brief. They render correctly and must not be posted.`,
      `Replace the copy in specs/post-${fixtures[0].post}.json verbatim from its brief, set provenance to "brief" or "converted-from-notion-script", re-render, then export.`);
  }

  // 3 - Published and unmeasured. Close the edge that makes this a loop.
  const lagCutoff = new Date(today.getTime() - MEASURE_LAG_DAYS * 864e5).toISOString().slice(0, 10);
  const measurable = Object.values(perf.posts || {})
    .filter((p) => p.publishedAt && p.publishedAt <= lagCutoff && !isScored(p));
  if (!machineOnly && measurable.length > 0) {
    return act('MEASURE',
      `${measurable.length} post(s) live for over a week with no insights recorded. Until this runs, every claim about what works on this account is a guess.`,
      `Add saves, shares and reach (views on TikTok) for ${measurable.map((p) => `${p.post ? `post-${p.post}` : p.title} on ${platformOf(p)}`).join(', ')} to private/results.csv, then npm run loop. docs/CLOSING-THE-LOOP.md says how to read them.`);
  }

  // 4 - Specs exist and have not rendered. Cheapest possible throughput.
  if (c.spec > 0) {
    return act('RENDER',
      `${c.spec} spec(s) validated and unrendered. 6.3s each. There is no cheaper unit of progress in this system.`,
      `./run.sh specs/post-N.json for ${atStage('spec', ledger).map((p) => p.post).join(', ')}, both canvases.`);
  }

  // 5 - Scripted copy exists that has never become a spec. Drain, do not fill.
  if (c.scripted > 0 && !held) {
    return act('BUILD_SPECS',
      `${c.scripted} post(s) have verbatim copy and no spec. Converting existing copy is strictly better than writing new copy.`,
      `Convert the next batch to specs/post-N.json. Copy verbatim, provenance set honestly, PantryPal to fond as a mechanical substitution only. Never write a line to fill a hole - flag it.`);
  }

  // 5b - A test finished and nobody acted on it. The answer outranks any new idea.
  for (const exp of experiments.filter((e) => e.status === 'running')) {
    const j = judgeExperiment(exp, perf);
    if (['not-started', 'collecting'].includes(j.verdict)) continue;
    return act('APPLY_LESSON',
      `The test "${exp.question}" is finished: ${j.verdict}. ${j.why}`,
      `${exp.then[j.verdict]} Run npm run loop to log it, then set the test's status to "done" in state/experiments.json.`);
  }

  // 6 - A retired format is still in rotation.
  if (signal.ready && signal.retire.length) {
    return act('RETIRE_FORMAT',
      `Format(s) ${signal.retire.join(', ')} underperformed the account median ${gtm.organicMetrics.killCriterion.consecutiveMisses} posts running, by more than luck explains. GTM kill criterion fires.`,
      `Redesign or retire ${signal.retire.join(', ')} before any new post uses it.`);
  }

  // 7 - The freshness pool is stale. Blocks concept work by design.
  const cutoff = Date.now() - 14 * 864e5;
  const live = (fresh.items || []).filter((i) => new Date(i.observedAt || 0).getTime() >= cutoff);
  if (!live.length) {
    return act('HARVEST',
      'No outer-world observations inside 14 days. The entropy guard will refuse every new concept until this is refilled, which is intentional.',
      `Harvest from the free stack (${gtm.research.sources.map((s) => s.name).join(', ')}) into state/freshness.json. Deliverable per GTM: ${gtm.research.deliverable}`);
  }

  // 8 - Gaps: copy that exists but is not in this repo. Blocked on Adi, not the engine.
  if (held) return holdAct();

  if (!machineOnly && c.gap > 0) {
    return act('REQUEST_BRIEFS',
      `${c.gap} post(s) have no retrievable copy. The engine must not write it.`,
      `Locate the missing brief files and copy them into briefs/. See specs/COVERAGE.md for the exact filenames.`, true);
  }

  // 9 - Only now is writing new copy the right move, and only under the drain gate.
  if (undrained > DRAIN_CEILING) {
    return act('DRAIN_FIRST',
      `${undrained} undrained post(s) against a ceiling of ${DRAIN_CEILING}. Generating more copy here is precisely the six-week failure.`,
      'Publish or render down to the ceiling first.', true);
  }
  return act('GENERATE',
    'Every existing post is drained, measured and current. New copy is finally the highest-value action.',
    `Generate one concept. It must pass src/entropy.mjs judge() - which requires citing a live observation from state/freshness.json - and must use an angle from gtm.json. ${signal.clear && signal.best.length ? `Clearly ahead: ${signal.best.map((b) => `${b.kind} "${b.name}"`).join(', ')}.` : signal.note}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const d = decide();
  const bar = (n, w = 28) => '#'.repeat(Math.min(w, n)) + (n > w ? `+${n - w}` : '');
  console.log('\n  STATE');
  for (const [k, v] of Object.entries(d.census)) if (v) console.log(`    ${k.padEnd(10)} ${String(v).padStart(3)}  ${bar(v)}`);
  console.log(`\n  SIGNAL\n    ${d.signal.note}`);
  console.log(`\n  NEXT ACTION  ->  ${d.action}${d.blocked ? '   [BLOCKED ON ADI]' : ''}`);
  console.log(`    why:  ${d.why}`);
  console.log(`    do:   ${d.what}\n`);
  logDecision({ action: d.action, census: d.census, blocked: d.blocked });
}
