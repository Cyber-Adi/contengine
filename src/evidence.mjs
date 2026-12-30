// evidence.mjs -- is a difference big enough to act on, or can't we tell?
//
// Before this file, three measured posts counted as a signal however few people saw
// them. At 40 reach one share scores 0.1 and looks like a winner, and three identical
// formats got one of them "retired" about a quarter to a half of the time by luck
// (src/test-loop.mjs holds the new rule under one in ten). So there is now a third answer:
// CAN'T TELL. A can't-tell result never re-orders, retires or recommends anything.
//
// A verdict needs BOTH tests, because each is blind where the other sees:
//   pooled  is the gap in saves plus sends bigger than chance, given how many people saw each side?
//   ranked  do the side's posts mostly sit above (or below) the rest, one post one vote?
// The pooled test alone calls one viral post a trend. With posts that vary as much as real
// ones do, it was wrong up to 71% of the time in simulation. The ranked test needs about ten
// posts before it can say anything, so that is the practical minimum, not three.
//
// Actions = saves + sends, counted, not weighted: the weighted score in gtm.json still
// ranks posts, but only a count can say whether luck explains the gap.

/** People (reach, or TikTok views) each side needs before a comparison is read at all. */
export const MIN_SIDE_EXPOSURE = 600;
/** Saves plus sends the two sides need between them. */
export const MIN_ACTIONS = 10;
/** Chance of a gap this big between two equal sides. Strict because several segments are checked. */
export const MAX_LUCK = 0.02;
/** Posts per side, so one lucky post cannot carry a verdict. */
export const MIN_SIDE_POSTS = 3;
/** Insights settle about a week after posting; earlier reads are kept but never scored. */
export const SETTLE_DAYS = 7;

export const platformOf = (row) => row.platform || 'instagram';
/** What "seen" means: reach on Instagram, views on TikTok (it reports no per-post reach we rely on). */
export const exposureOf = (row) => (platformOf(row) === 'tiktok' ? row.views : row.reach);
export const actionsOf = (row) => row.saves + (Number.isFinite(row.sends) ? row.sends : 0);

/** False only when we know the numbers were read too early. An unknown read date is accepted. */
export function isSettled(row) {
  if (!row.readAt || !row.publishedAt) return true;
  return (Date.parse(row.readAt) - Date.parse(row.publishedAt)) / 864e5 >= SETTLE_DAYS;
}
export const isScored = (row) => !!row && exposureOf(row) > 0 && Number.isFinite(row.saves) && isSettled(row);

const lnFact = (() => {
  const memo = [0];
  return (n) => { for (let i = memo.length; i <= n; i++) memo[i] = memo[i - 1] + Math.log(i); return memo[n]; };
})();

/** Two-sided exact binomial: k of n actions landed on a side holding `share` of the people. */
export function luck(k, n, share) {
  if (!n) return 1;
  const pmf = (i) => Math.exp(lnFact(n) - lnFact(i) - lnFact(n - i) + i * Math.log(share) + (n - i) * Math.log(1 - share));
  const seen = pmf(k) * (1 + 1e-9);
  let p = 0;
  for (let i = 0; i <= n; i++) { const q = pmf(i); if (q <= seen) p += q; }
  return Math.min(1, p);
}

/** Two-sided exact rank-sum test on per-post values, ties sharing a rank. Exact because samples are tiny. */
export function rankLuck(a, b) {
  const all = [...a, ...b].sort((x, y) => x - y);
  const rank2 = (v) => all.indexOf(v) + all.lastIndexOf(v) + 2; // twice the mid-rank, so it stays whole
  const ranks = all.map(rank2), n = all.length, k = a.length;
  const seen = Math.abs(a.reduce((t, v) => t + rank2(v), 0) - k * (n + 1));
  const ways = Array.from({ length: k + 1 }, () => new Map());
  ways[0].set(0, 1);
  for (const r of ranks) for (let j = k; j > 0; j--) for (const [s, c] of ways[j - 1]) ways[j].set(s + r, (ways[j].get(s + r) || 0) + c);
  let total = 0, extreme = 0;
  for (const [s, c] of ways[k]) { total += c; if (Math.abs(s - k * (n + 1)) >= seen) extreme += c; }
  return total ? extreme / total : 1;
}

export const pool = (rows) => ({
  posts: rows.length,
  exposure: rows.reduce((a, r) => a + r.exposure, 0),
  actions: rows.reduce((a, r) => a + r.actions, 0),
});

/**
 * Compare two groups of scored rows ({ exposure, actions }).
 * verdict: 'better' | 'worse' (side vs rest) | 'cant-tell', with the reason in words.
 */
export function compare(sideRows, restRows) {
  const side = pool(sideRows), rest = pool(restRows);
  const out = (verdict, why, p = null) => ({ verdict, why, luck: p === null ? null : Number(p.toFixed(4)), side, rest });
  if (side.posts < MIN_SIDE_POSTS || rest.posts < MIN_SIDE_POSTS) return out('cant-tell', `needs ${MIN_SIDE_POSTS} posts a side, has ${side.posts} and ${rest.posts}`);
  if (side.exposure < MIN_SIDE_EXPOSURE || rest.exposure < MIN_SIDE_EXPOSURE) return out('cant-tell', `needs ${MIN_SIDE_EXPOSURE} people a side, has ${side.exposure} and ${rest.exposure}`);
  const n = side.actions + rest.actions;
  if (n < MIN_ACTIONS) return out('cant-tell', `needs ${MIN_ACTIONS} saves plus sends in total, has ${n}`);
  const rate = (r) => r.actions / r.exposure;
  const p = Math.max(luck(side.actions, n, side.exposure / (side.exposure + rest.exposure)), rankLuck(sideRows.map(rate), restRows.map(rate)));
  if (p > MAX_LUCK) return out('cant-tell', 'the gap could still be luck', p);
  // Both tests can be sure and disagree on direction (one huge post against many small ones).
  const mid = (rows) => { const s = rows.map(rate).sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const pooledUp = side.actions / side.exposure > rest.actions / rest.exposure;
  if (pooledUp !== mid(sideRows) > mid(restRows)) return out('cant-tell', 'one post is carrying the total', p);
  return out(pooledUp ? 'better' : 'worse', 'the gap is too big to be luck', p);
}
