// experiment.mjs -- reads a planned A/B test against the rules written BEFORE it ran.
//
// state/experiments.json holds the question, the sides, the slots and the pass mark. This
// file only applies them, so nobody (human or model) can move the bar after seeing numbers.
// Rows join a test through the `experiment` and `slot` columns of results.csv.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './tokens.mjs';
import { exposureOf, actionsOf, isScored, platformOf, pool } from './evidence.mjs';

export function loadExperiments(file = path.join(ROOT, 'state', 'experiments.json')) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).experiments || []; }
  catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`state/experiments.json: ${e.message}`); }
}

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * verdict: not-started | collecting | cant-tell | neither | win | no-win
 *   cant-tell  too few people saw it. The test failed, not the idea.
 *   neither    enough people saw it and nobody kept or followed. That IS an answer.
 */
export function judgeExperiment(exp, performance) {
  const { control, challenger, minRatio, minExtraActions, minSideExposure, minMedianExposure, earlyStopAfter, deadRate } = exp.rules;
  const all = Object.values((performance && performance.posts) || {})
    .filter((r) => r.experiment === exp.id && platformOf(r) === exp.platform);
  const posted = new Set(all.map((r) => r.slot));
  const read = exp.slots.flatMap((s) => all.filter((r) => r.slot === s.slot && isScored(r) && Number.isFinite(r.sends))
    .map((r) => ({ slot: s.slot, arm: s.arm, exposure: exposureOf(r), actions: actionsOf(r), follows: r.follows })));
  const side = (arm) => { const p = pool(read.filter((r) => r.arm === arm)); return { ...p, rate: p.exposure ? p.actions / p.exposure : 0 }; };
  const a = side(control), b = side(challenger);
  const nextSlot = exp.slots.find((s) => !posted.has(s.slot)) || null;
  const out = (verdict, why) => ({ id: exp.id, verdict, why, read: read.length, slots: exp.slots.length, nextSlot, sides: { [control]: a, [challenger]: b } });

  if (!posted.size) return out('not-started', 'nothing posted yet');
  if (read.length >= earlyStopAfter && median(read.map((r) => r.exposure)) < minMedianExposure) {
    return out('cant-tell', `the middle post reached ${median(read.map((r) => r.exposure))}, under the ${minMedianExposure} this test needs. Stop here, don't extend it.`);
  }
  if (read.length < exp.slots.length) return out('collecting', `${read.length} of ${exp.slots.length} posts read`);
  if (a.exposure < minSideExposure || b.exposure < minSideExposure) {
    return out('cant-tell', `${control} was seen ${a.exposure} times and ${challenger} ${b.exposure}, and each side needs ${minSideExposure}. Don't extend it.`);
  }
  if (a.rate < deadRate && b.rate < deadRate) {
    if (read.some((r) => !Number.isFinite(r.follows))) return out('collecting', 'both sides look dead, but follows are missing for at least one post and the rule needs them');
    if (read.every((r) => r.follows === 0)) return out('neither', 'enough people saw both sides, and almost nobody saved, shared or followed');
  }
  const extra = b.actions - a.actions;
  if (b.rate >= minRatio * a.rate && extra >= minExtraActions) return out('win', `${challenger} earned ${b.actions} saves plus shares against ${a.actions}`);
  return out('no-win', `${challenger} earned ${b.actions} saves plus shares against ${a.actions}, short of the pass mark set before the test`);
}
