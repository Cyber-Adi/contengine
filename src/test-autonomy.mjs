// test-autonomy.mjs — fixtures for the autonomy layer (gate 6, entropy guard,
// decision loop). Same discipline as tools/test_gates.py: every check gets a
// deliberately broken input and must catch it. A gate that passes a known-bad
// fixture is worse than no gate, because it manufactures confidence.
import fs from 'node:fs';
import { gtmCheck } from './gtm-check.mjs';
import { planSwaps, applySwapText, restoreText, swapText } from '../tools/setup-cta.mjs';
import { gtm, launchCheck, ctaLine } from './gtm.mjs';
import { validateSpec } from './validate.mjs';
import { judge, hookShape } from './entropy.mjs';
import { decide, performanceSignal, formatOf } from './decide.mjs';
import { saveFreshness, loadFreshness, isPublishable } from './state.mjs';
import os from 'node:os';
import path from 'node:path';
import { saveRefinery, loadRefinery, setPostStage, STAGES as REFINERY_STAGES } from './refinery-state.mjs';
import { validateCritique, parseNote } from './critic.mjs';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok    ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n          ${e.message}`); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const hasCheck = (r, c, lvl) => r.findings.some((f) => f.check === c && (!lvl || f.level === lvl));

const spec = (over = {}, slideCopy = {}) => ({
  postNumber: 999, title: 'fixture', pillar: 'The $2913 Problem', ctaTier: 'Tier 1',
  provenance: 'brief', gtmAngle: 'money-leak',
  slides: [{ index: 1, archetype: 'hook', copy: { headline: 'A clean headline about food.', ...slideCopy } }],
  ...over
});

console.log('\nGATE 6 · GTM conformance');
t('clean spec passes', () => assert(gtmCheck(spec()).verdict === 'PASS', 'clean spec should pass'));
t('catches traction claim', () =>
  assert(hasCheck(gtmCheck(spec({}, { headline: 'Join thousands of households already saving' })), 'honesty', 'FAIL'),
    'should FAIL on a pre-launch traction claim'));
t('catches "customers"', () =>
  assert(hasCheck(gtmCheck(spec({}, { body: 'Our customers save money.' })), 'honesty', 'FAIL'),
    'should FAIL: founding member, never customer'));
t('catches numeric user claim', () =>
  assert(hasCheck(gtmCheck(spec({}, { body: '12,000 households use fond every week.' })), 'honesty', 'FAIL'),
    'should FAIL on a numeric traction pattern'));
t('catches unknown ctaTier', () =>
  assert(hasCheck(gtmCheck(spec({ ctaTier: 'Tier 9' })), 'cta-tier', 'FAIL'), 'should FAIL on an undefined tier'));
t('catches unknown angle', () =>
  assert(hasCheck(gtmCheck(spec({ gtmAngle: 'invented-angle' })), 'unknown-angle', 'FAIL'),
    'should FAIL on an angle outside the matrix'));
t('warns on unsourced hero number', () =>
  assert(hasCheck(gtmCheck(spec({}, { heroNumber: '87%' })), 'unsourced-hero', 'WARN'),
    'should WARN on a figure not in gtm.json'));
t('accepts the sourced hero number', () =>
  assert(!hasCheck(gtmCheck(spec({}, { heroNumber: '$2,913' })), 'unsourced-hero'),
    'EPA 2025 figure is sourced and must not warn'));
t('reads diagram labels, not just copy', () =>
  assert(hasCheck(gtmCheck(spec({ slides: [{ index: 1, archetype: 'value', copy: { headline: 'ok' },
      diagram: { kind: 'bar-compare', data: { labels: ['trusted by 40,000 users'] } } }] })), 'honesty', 'FAIL'),
    'a dishonest claim hiding in a diagram label must still fail'));

console.log('\nSCHEMA · layout content');
// Built by mutating a real, fully valid spec: a hand-rolled minimal spec fails on
// unrelated required fields (thread zone, 5-slide minimum) and would prove nothing
// about the layout rule. Caught by the fixture itself on first run.
const base = () => JSON.parse(fs.readFileSync(new URL('../specs/post-32.json', import.meta.url), 'utf8'));
const withSlide = (patch) => { const s = base(); s.slides[1] = { ...s.slides[1], ...patch }; return s; };
const rejects = (spec) => { try { validateSpec(spec); return false; } catch { return true; } };
t('empty split-compare is REJECTED', () =>
  assert(rejects(withSlide({ layout: 'split-compare', copy: { headline: 'h' } })),
    'split-compare with no copy.items renders two empty boxes, and passed all six gates on post-31'));
t('split-compare with panels is accepted', () =>
  assert(!rejects(withSlide({ layout: 'split-compare', copy: { headline: 'h', items: ['a', 'b'] } })),
    'a properly filled split-compare must still validate'));
t('one-item stack-list is REJECTED', () =>
  assert(rejects(withSlide({ layout: 'stack-list', copy: { headline: 'h', items: ['only one'] } })),
    'a list of one is not a list'));
t('empty quadrant-card is REJECTED', () =>
  assert(rejects(withSlide({ layout: 'quadrant-card', copy: { headline: 'h' } })),
    'quadrant-card with no quadrants renders empty cells'));

console.log('\nENTROPY GUARD');
const saved = loadFreshness();
saveFreshness({ items: [{ id: 'tt-001', source: 'tiktok-creative-center',
  observed: 'Food ads opening on a static object with no face are outperforming talking-head openers.',
  observedAt: new Date().toISOString() }] });
const recent = [
  { post: 44, hook: 'Your fridge is costing you $2,913 a year', angle: 'money-leak' },
  { post: 45, hook: 'Your crisper drawer has one job', angle: 'money-leak' },
  { post: 46, hook: 'Your eggs are fine. Your label lied.', angle: 'date-label-lie' }
];
t('near-duplicate hook is refused', () => {
  const r = judge({ hook: 'Your fridge is costing you $2,913 each year', angle: 'money-leak', citations: ['tt-001'] }, recent);
  assert(!r.ok && r.findings.some((f) => f.check === 'repetition'), 'should refuse an 80%-overlap hook');
});
t('novel hook with a citation is allowed', () => {
  const r = judge({ hook: 'Freezer burn is not spoilage and the difference is worth $200', angle: 'takeout-guilt', citations: ['tt-001'] }, recent);
  assert(r.ok, `should allow a novel, cited concept: ${JSON.stringify(r.findings)}`);
});
t('uncited concept is refused even when novel', () => {
  const r = judge({ hook: 'Freezer burn is not spoilage and the difference is worth $200', angle: 'takeout-guilt' }, recent);
  assert(!r.ok && r.findings.some((f) => f.check === 'no-citation'),
    'novelty sourced only from the account\'s own history is how entropy starts');
});
t('stale freshness pool blocks generation', () => {
  saveFreshness({ items: [{ id: 'old-1', source: 'reddit', observed: 'x',
    observedAt: new Date(Date.now() - 40 * 864e5).toISOString() }] });
  const r = judge({ hook: 'A completely unrelated angle about freezer physics', citations: ['old-1'] }, recent);
  assert(!r.ok && r.findings.some((f) => f.check === 'freshness-empty'), 'a 40-day-old pool must not count');
});
t('shape run is caught', () => {
  saveFreshness({ items: [{ id: 'f1', source: 'reddit', observed: 'x', observedAt: new Date().toISOString() }] });
  // All four share shape "possessive-open": open on "Your", no number, no negation.
  // (The earlier version of this fixture was wrong, not the gate - its history hooks
  // carried digits, making them "numeric+possessive-open" and a different move.)
  const runRecent = ['Your crisper drawer is working against you', 'Your freezer is doing half a job',
    'Your pantry is hiding something'].map((hook, i) => ({ post: i + 1, hook, angle: 'money-leak' }));
  const r = judge({ hook: 'Your last thing is also broken somehow', citations: ['f1'] }, runRecent);
  assert(r.findings.some((f) => f.check === 'shape-run'), `4th identical shape should fire; shape=${hookShape('Your last thing is also broken somehow')}`);
});
saveFreshness(saved);

console.log('\nDECISION LOOP');
t('kill criterion fires after 3 consecutive misses', () => {
  const perf = { posts: Object.fromEntries([
    ...[70, 75, 85, 88, 92].map((saves, i) => [String(11 + i), { post: 11 + i, reach: 1000, saves, sends: 30, format: 'good', publishedAt: `2026-07-0${i + 1}` }]),
    ['1', { post: 1, reach: 1000, saves: 90, sends: 40, format: 'good', publishedAt: '2026-08-01' }],
    ['2', { post: 2, reach: 1000, saves: 80, sends: 35, format: 'good', publishedAt: '2026-08-03' }],
    ['3', { post: 3, reach: 1000, saves: 5, sends: 1, format: 'tired', publishedAt: '2026-08-05' }],
    ['4', { post: 4, reach: 1000, saves: 4, sends: 1, format: 'tired', publishedAt: '2026-08-07' }],
    ['5', { post: 5, reach: 1000, saves: 3, sends: 0, format: 'tired', publishedAt: '2026-08-09' }]
  ]) };
  const s = performanceSignal(perf, { specFor: () => null });
  assert(s.ready && s.retire.includes('tired'), `should retire "tired": ${JSON.stringify(s)}`);
});
t('refuses to claim a signal from under 3 posts', () => {
  const s = performanceSignal({ posts: { 1: { post: 1, reach: 100, saves: 9, sends: 2 } } });
  assert(!s.ready, 'two posts is not a signal');
});
t('drain beats generate', () => {
  const ledger = { posts: Object.fromEntries(
    Array.from({ length: 20 }, (_, i) => [String(i), { post: i, stage: 'approved' }])) };
  const d = decide({ schedule: {}, ledger, perf: { posts: {} }, fresh: { items: [] } });
  assert(d.action === 'PUBLISH', `20 approved posts must not produce GENERATE, got ${d.action}`);
});
t('a fixture-provenance post is not publishable', () => {
  const ledger = { posts: { 5: { post: 5, stage: 'approved', provenance: 'reconstructed-fixture' } } };
  const d = decide({ schedule: {}, ledger, perf: { posts: {} }, fresh: { items: [{ id: 'f', observedAt: new Date().toISOString() }] } });
  assert(d.action !== 'PUBLISH', `must not send you to publish reconstructed copy, got ${d.action}`);
  assert(d.action === 'REPLACE_FIXTURE', `should ask for the real brief copy, got ${d.action}`);
});
t('a real-brief post IS publishable', () => {
  const ledger = { posts: { 5: { post: 5, stage: 'approved', provenance: 'brief' } } };
  const d = decide({ schedule: {}, ledger, perf: { posts: {} }, fresh: { items: [] } });
  assert(d.action === 'PUBLISH', `real copy that passed its gates must be published, got ${d.action}`);
});
t('machine-only never returns a human action', () => {
  const ledger = { posts: { 5: { post: 5, stage: 'approved', provenance: 'brief' }, 7: { post: 7, stage: 'scripted' } } };
  const d = decide({ schedule: {}, ledger, perf: { posts: {} }, fresh: { items: [] }, machineOnly: true });
  assert(!['PUBLISH', 'MEASURE', 'REQUEST_BRIEFS'].includes(d.action), `machine-only returned human action ${d.action}`);
  assert(d.action === 'BUILD_SPECS', `with copy waiting, the machine should drain it, got ${d.action}`);
});
t('a full ready buffer holds copy generation', () => {
  const posts = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [String(900 + i), { post: 900 + i, stage: 'approved', provenance: 'brief' }]));
  posts['7'] = { post: 7, stage: 'scripted' };
  const fresh = { items: [{ id: 'f', observedAt: new Date().toISOString() }] };
  const d = decide({ schedule: {}, ledger: { posts }, perf: { posts: {} }, fresh, machineOnly: true, schedule: {} });
  assert(d.action === 'HOLD', `6 unscheduled ready posts must hold copy work, got ${d.action}`);
});

t('SCHEDULE fires for an unscheduled post planned inside 28 days, and machine mode does not block on it', () => {
  const today = new Date('2026-10-07T12:00:00Z');
  const ledger = { posts: { 5: { post: 5, stage: 'approved', provenance: 'brief' } } };
  const schedule = { 5: { date: '2026-10-13', time: '15:00', status: 'planned' } };
  const base = { ledger, perf: { posts: {} }, fresh: { items: [] }, today, schedule };
  const human = decide(base);
  assert(human.action === 'SCHEDULE', `expected SCHEDULE, got ${human.action}`);
  assert(/META-SCHEDULING-AGENT/.test(human.what), 'SCHEDULE must point at the scheduling brief');
  const machine = decide({ ...base, machineOnly: true });
  assert(machine.action !== 'SCHEDULE' && !machine.blocked, `machine mode must not block on scheduling, got ${machine.action}`);
  const later = decide({ ...base, schedule: { 5: { date: '2026-12-01', status: 'planned' } } });
  assert(later.action === 'PUBLISH', `a post planned beyond 28 days is not SCHEDULE, got ${later.action}`);
  const done = decide({ ...base, schedule: { 5: { date: '2026-10-13', status: 'scheduled' } } });
  assert(done.action !== 'SCHEDULE', `a scheduled post needs no SCHEDULE, got ${done.action}`);
});

// Ten posts, not five: since src/evidence.mjs the kill rule also has to rule out luck, and
// three posts against two never can. The gate got stricter; the "tired" rows are unchanged.
const tiredRows = () => ({
  ...Object.fromEntries([70, 75, 85, 88, 92].map((saves, i) => [11 + i,
    { post: 11 + i, reach: 1000, saves, sends: 30, format: 'good', publishedAt: `2026-07-0${i + 1}` }])),
  1: { post: 1, reach: 1000, saves: 90, sends: 40, format: 'good', publishedAt: '2026-08-01' },
  2: { post: 2, reach: 1000, saves: 80, sends: 35, format: 'good', publishedAt: '2026-08-03' },
  3: { post: 3, reach: 1000, saves: 5, sends: 1, format: 'tired', publishedAt: '2026-08-05' },
  4: { post: 4, reach: 1000, saves: 4, sends: 1, format: 'tired', publishedAt: '2026-08-07' },
  5: { post: 5, reach: 1000, saves: 3, sends: 0, format: 'tired', publishedAt: '2026-08-09' },
});
const noSpec = { specFor: () => null };

t('HOLD no longer blocks RETIRE_FORMAT', () => {
  const posts = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [String(900 + i), { post: 900 + i, stage: 'approved', provenance: 'brief' }]));
  const d = decide({ schedule: {}, ledger: { posts }, perf: { posts: tiredRows() }, fresh: { items: [] }, machineOnly: true, schedule: {}, ...noSpec });
  assert(d.action === 'RETIRE_FORMAT', `a full buffer must not mask a decaying format, got ${d.action}`);
});

t('a post missing saves or reach is unscored, not a miss', () => {
  const s = performanceSignal({ posts: { ...tiredRows(), 6: { post: 6, reach: 1000, format: 'tired', publishedAt: '2026-08-11' },
    7: { post: 7, saves: 50, format: 'good', publishedAt: '2026-08-12' } } }, noSpec);
  assert(s.ready && s.n === 10 && s.unscored === 2, `unscored accounting wrong: ${JSON.stringify(s)}`);
  const few = performanceSignal({ posts: { 1: { post: 1, reach: 100, saves: 5 }, 2: { post: 2, reach: 100 }, 3: { post: 3, saves: 4 } } }, noSpec);
  assert(!few.ready && few.n === 1 && few.unscored === 2, 'unscored posts must not count toward the 3-post minimum');
  const gap = performanceSignal({ posts: { ...tiredRows(), 4: { post: 4, format: 'tired', publishedAt: '2026-08-07' }, 5: { post: 5, format: 'tired', publishedAt: '2026-08-09' } } }, noSpec);
  assert(!gap.retire.includes('tired'), 'two unscored posts must not extend a run of misses to 3');
});

t('3 scored misses retire a format, 2 do not', () => {
  assert(performanceSignal({ posts: tiredRows() }, noSpec).retire.includes('tired'), '3 scored misses should retire');
  const rec = performanceSignal({ posts: { ...tiredRows(), 5: { post: 5, reach: 1000, saves: 95, sends: 45, format: 'tired', publishedAt: '2026-08-09' } } }, noSpec);
  assert(!rec.retire.includes('tired'), 'a recovery on the third post must not retire');
  const r = tiredRows();
  const two = performanceSignal({ posts: { ...(({ 5: _, ...rest }) => rest)(r), 6: { post: 6, reach: 1000, saves: 60, sends: 20, format: 'good', publishedAt: '2026-08-10' } } }, noSpec);
  assert(!two.retire.includes('tired'), '2 misses must not retire');
});

t('format is the declared spec field, else the dominant non-cta layout', () => {
  assert(formatOf({}, { format: 'decl', slides: [{ layout: 'a' }] }) === 'decl', 'declared wins');
  const slides = ['a', 'b', 'b', 'cta-card', 'cta-card', 'cta-card'].map((layout) => ({ layout }));
  assert(formatOf({}, { slides }) === 'b', 'cta-card excluded; majority beats slide 1');
});

t('a scheduled future post is not due for measurement', () => {
  const ledger = { posts: { 5: { post: 5, stage: 'published', provenance: 'brief' }, 7: { post: 7, stage: 'scripted' } } };
  const future = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const d = decide({ schedule: {}, ledger, perf: { posts: { 5: { post: 5, publishedAt: future } } }, fresh: { items: [] } });
  assert(d.action !== 'MEASURE', `a post going live in 5 days has no numbers yet, got ${d.action}`);
});
t('a post live 8 days with no numbers IS due', () => {
  const ledger = { posts: { 5: { post: 5, stage: 'published', provenance: 'brief' } } };
  const past = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
  const d = decide({ schedule: {}, ledger, perf: { posts: { 5: { post: 5, publishedAt: past } } }, fresh: { items: [] } });
  assert(d.action === 'MEASURE', `8 days live, unmeasured, should be MEASURE, got ${d.action}`);
});
t('generate only when the board is genuinely clear', () => {
  const d = decide({ schedule: {}, ledger: { posts: { 1: { post: 1, stage: 'measured' } } }, perf: { posts: {} },
    fresh: { items: [{ id: 'f', observedAt: new Date().toISOString() }] } });
  assert(d.action === 'GENERATE', `clear board should generate, got ${d.action}`);
});

console.log('\nVISION CRITIC');
const good = { stop: 4, stand: 4, arrive: 5, save: 4, family: 5 };
t('a clean critique is accepted', () => assert(validateCritique({ scores: good }).ok, 'all >= 4 needs no citations'));
t('a missing dimension is REJECTED', () => assert(!validateCritique({ scores: { ...good, save: undefined } }).ok, 'missing save should fail'));
t('a score of 6 or 0 or 3.5 is REJECTED', () => {
  for (const bad of [6, 0, 3.5]) assert(!validateCritique({ scores: { ...good, stop: bad } }).ok, `stop=${bad} should fail`);
});
t('a score under 4 with no citation is REJECTED', () => assert(!validateCritique({ scores: { ...good, stop: 2 } }).ok, 'bare low score should fail'));
t('a low score citing slide and element is accepted', () => {
  const f = [{ dimension: 'stop', slide: 1, element: 'five-line serif headline' }];
  assert(validateCritique({ scores: { ...good, stop: 2 }, findings: f }).ok, 'cited low score should pass');
});
t('a citation for the WRONG dimension does not excuse a low score', () => {
  const f = [{ dimension: 'save', slide: 1, element: 'five-line serif headline' }];
  assert(!validateCritique({ scores: { ...good, stop: 2 }, findings: f }).ok, 'citation must match the dimension');
});
t('a citation with no real element is REJECTED', () => {
  const f = [{ dimension: 'stop', slide: 1, element: ' ' }];
  assert(!validateCritique({ scores: { ...good, stop: 2 }, findings: f }).ok, 'blank element should fail');
});
t('note parsing keeps colons inside the element', () => {
  const n = parseNote('stop:1:hook: five lines');
  assert(n && n.slide === 1 && n.element === 'hook: five lines', 'element should keep its own colon');
  assert(parseNote('garbage') === null, 'unparseable note should be null');
});

console.log('\nREFINERY CONTRACT (S0)');
const refined = (over = {}) => {
  const b = base();
  const first = b.slides[0].copy;
  return { ...b, provenance: 'refined', variant: 'B', refinedFrom: b.postNumber, picked: false,
    originalCopy: b.slides.map((sl) => sl.copy),
    refinement: { round: 1, model: 'claude-sonnet-5-5', at: '2026-10-02T00:00:00.000Z',
      changes: [{ slide: 1, field: 'headline', from: String(first.headline ?? ''), to: 'x', why: 'tighter' }] },
    ...over };
};
t('variant B without originalCopy is REJECTED', () => {
  const { originalCopy, ...noOrig } = refined();
  assert(rejects(noOrig), 'variant B must require originalCopy');
  try { validateSpec(noOrig); } catch (e) { assert(/originalCopy/.test(e.message), `rejected for the wrong reason: ${e.message}`); }
});
t('good variant B with originalCopy validates', () => { validateSpec(refined()); });
t('refinement change with empty why is REJECTED', () => {
  const b = refined();
  assert(rejects({ ...b, refinement: { ...b.refinement, changes: [{ ...b.refinement.changes[0], why: '' }] } }), 'why must be non-empty');
});
t('variant A needs no originalCopy', () => { validateSpec({ ...base(), variant: 'A' }); });
t('refined spec without picked:true is excluded by the ready filter', () => {
  assert(!isPublishable({ provenance: 'refined' }), 'unpicked refined must not ship');
  assert(!isPublishable({ provenance: 'refined', picked: false }), 'picked:false must not ship');
  assert(isPublishable({ provenance: 'refined', picked: true }), 'picked refined may ship');
  assert(isPublishable({ provenance: 'brief' }), 'brief ships');
  assert(!isPublishable({ provenance: 'reconstructed-fixture' }), 'fixture never ships');
});
t('saveRefinery leaves valid JSON and no temp file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refinery-'));
  const file = path.join(dir, 'refinery.json');
  saveRefinery({ posts: { 5: { stage: 'queued' } } }, file);
  saveRefinery(setPostStage(loadRefinery(file), 5, 'designing'), file);
  const back = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert(back.posts['5'].stage === 'designing' && back.updatedAt, 'state persisted');
  assert(fs.readdirSync(dir).join() === 'refinery.json', `temp lingered: ${fs.readdirSync(dir)}`);
  assert(REFINERY_STAGES.includes('vault'), 'stage enum');
  let threw = false; try { setPostStage({ posts: {} }, 5, 'bogus'); } catch { threw = true; }
  assert(threw, 'unknown stage rejected');
});

console.log('\nCTA honesty (setup phase)');
const SETUP = { phase: 'setup', waitlistLive: false, foundingMemberLive: false };
const LIVE = { phase: 'live', waitlistLive: true, foundingMemberLive: false };
t('Tier-2 caption fails with waitlistLive:false and passes with true', () => {
  const cap = `Save this.\n${gtm.ctas['Tier 2'].text}\n`;
  assert(launchCheck(cap, 'caption', SETUP).length > 0, 'waitlist/link in bio must fail in setup');
  assert(launchCheck(cap, 'caption', LIVE).length === 0, 'Tier 2 text passes once waitlist is live');
  assert(launchCheck('Link in bio. Pre-order now.', 'caption', SETUP).length >= 2, 'link in bio and pre-order both caught');
});
t('Tier-3 text fails unless foundingMemberLive', () => {
  assert(launchCheck(gtm.ctas['Tier 3'].text, 'c', { ...LIVE, foundingMemberLive: false }).some((f) => f.match === gtm.ctas['Tier 3'].text), 'tier 3 blocked');
  assert(launchCheck(gtm.ctas['Tier 3'].text, 'c', { ...LIVE, foundingMemberLive: true }).length === 0, 'tier 3 allowed when live');
});
t('slide with Tier-2 text FAILs gate 6, and is WARN HOLD when held', () => {
  const s = spec({}, { body: gtm.ctas['Tier 2'].text });
  assert(hasCheck(gtmCheck(s, { launch: SETUP }), 'cta-not-live', 'FAIL'), 'unheld slide must fail');
  const held = gtmCheck({ ...s, hold: 'HOLD-UNTIL-LAUNCH' }, { launch: SETUP });
  assert(hasCheck(held, 'hold', 'WARN') && held.verdict === 'PASS', 'held reports WARN, no fail');
  assert(gtmCheck(s, { launch: LIVE }).verdict === 'PASS', 'passes once live');
});
t('rotated setup CTA is deterministic per post number', () => {
  for (let n = 0; n < 12; n++) {
    assert(ctaLine({ postNumber: n, ctaTier: 'Tier 2' }, SETUP) === gtm.ctas.setup[n % 4], `post ${n} wrong line`);
    assert(ctaLine({ postNumber: n, ctaTier: 'Tier 2' }, SETUP) === ctaLine({ postNumber: n, ctaTier: 'Tier 1' }, SETUP), 'same line any tier');
  }
  assert(ctaLine({ postNumber: 5, ctaTier: 'Tier 0' }, SETUP) === '', 'Tier 0 has no CTA line');
  assert(ctaLine({ postNumber: 5, ctaTier: 'Tier 2' }, LIVE) === gtm.ctas['Tier 2'].text, 'tier text once live');
  assert(!gtm.ctas.setup.some((l) => launchCheck(l, 'c', SETUP).length), 'setup lines are themselves honest');
});
t('held spec is not publishable', () => {
  assert(!isPublishable({ provenance: 'brief', hold: 'HOLD-UNTIL-LAUNCH' }), 'held must not ship');
  assert(isPublishable({ provenance: 'brief' }), 'unheld brief ships');
  let threw = false; try { validateSpec({ ...spec(), hold: 'nope' }); } catch { threw = true; }
  assert(threw, 'invalid hold value rejected by schema');
});

console.log('\nSETUP CTA SWAP');
const swapRaw = (n, ctaLine, hold) => JSON.stringify({ postNumber: n, title: 'fixture', pillar: 'The $2913 Problem', ctaTier: 'Tier 2', provenance: 'brief', gtmAngle: 'money-leak', slides: [{ index: 1, archetype: 'cta', copy: { headline: 'A clean headline about food.', ctaLine } }], ...(hold ? { hold: 'HOLD-UNTIL-LAUNCH' } : {}) }, null, 2) + '\n';
const swapped = (n, ctaLine, hold) => { const raw = swapRaw(n, ctaLine, hold); return applySwapText(raw, planSwaps(JSON.parse(raw))); };
t('swap is deterministic per post number', () => {
  for (let n = 1; n < 9; n++) {
    const w = planSwaps(JSON.parse(swapRaw(n, 'Join the waitlist - link in bio.')));
    assert(w.length === 1 && w[0].to === gtm.ctas.setup[n % 4] && w[0].rule === 'setup-cta', `post ${n} wrong swap`);
  }
});
t('swapped spec passes Gate 6', () => {
  const sp = JSON.parse(swapped(7, 'Join the waitlist - link in bio.', true));
  assert(!('hold' in sp) && sp.ctaSwap.length === 1, 'hold removed, swap logged');
  assert(gtmCheck(sp, { launch: SETUP }).verdict === 'PASS', 'swapped spec must pass');
});
t('restore round-trips byte-identical (held and unheld)', () => {
  for (const hold of [true, false]) {
    const raw = swapRaw(7, 'Join the waitlist - link in bio.', hold);
    assert(restoreText(swapped(7, 'Join the waitlist - link in bio.', hold)) === raw, `restore differs (hold=${hold})`);
  }
  const once = swapped(7, 'Link in bio.', false);
  assert(restoreText(restoreText(once)) === restoreText(once), 'restore idempotent');
  assert(planSwaps(JSON.parse(once)).length === 0, 'swap idempotent');
});
t('mixed field keeps the non-CTA sentence verbatim', () => {
  const to = swapText('fond tracks what you use. Link in bio.', gtm.ctas.setup[0]);
  assert(to === `fond tracks what you use. ${gtm.ctas.setup[0]}`, `got ${to}`);
  assert(swapText('A value sentence only.', gtm.ctas.setup[0]) === null, 'no CTA, no swap');
});
t('customer framing: third-party sentence passes, fond traction claim still fails', () => {
  const third = spec({}, { body: 'Meal kit companies have an average customer retention of 3-4 months.' });
  assert(gtmCheck(third, { launch: SETUP }).verdict === 'PASS', 'third-party customer sentence must pass');
  for (const txt of ['fond has customers who love it.', 'Our customers save money.', 'We have 40 customers.']) {
    assert(gtmCheck(spec({}, { body: txt }), { launch: SETUP }).verdict === 'FAIL', `must fail: ${txt}`);
  }
});
t('ctaSwap.to outside ctas.setup FAILS Gate 6', () => {
  const sp = JSON.parse(swapped(7, 'Join the waitlist - link in bio.'));
  const bad = { ...sp, slides: [{ ...sp.slides[0], copy: { ...sp.slides[0].copy, ctaLine: 'Follow us for updates.' } }], ctaSwap: [{ ...sp.ctaSwap[0], to: 'Follow us for updates.' }] };
  assert(hasCheck(gtmCheck(bad, { launch: SETUP }), 'cta-swap', 'FAIL'), 'off-list swap must fail');
  const left = { ...sp, slides: [{ ...sp.slides[0], copy: { ...sp.slides[0].copy, body: 'Join the waitlist.' } }] };
  assert(hasCheck(gtmCheck(left, { launch: SETUP }), 'cta-not-live', 'FAIL'), 'leftover waitlist still fails');
});
t('waitlist claim inside a list item FAILS Gate 6 (items arrays are slide copy too)', () => {
  const sp = JSON.parse(swapped(7, 'Join the waitlist - link in bio.'));
  const inItem = { ...sp, slides: [{ ...sp.slides[0], copy: { ...sp.slides[0].copy, items: ['There is a waitlist.', 'Second item.'] } }] };
  assert(hasCheck(gtmCheck(inItem, { launch: SETUP }), 'cta-not-live', 'FAIL'), 'waitlist in items[] must fail');
  const inObj = { ...sp, slides: [{ ...sp.slides[0], copy: { ...sp.slides[0].copy, items: [{ label: 'Our customers love it' }] } }] };
  assert(hasCheck(gtmCheck(inObj, { launch: SETUP }), 'honesty', 'FAIL'), 'traction claim in an item object must fail');
});

console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
