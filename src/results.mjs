// results.mjs -- the way numbers get in: one CSV, one line per post per platform.
//
//   private/results.csv     (git-ignored; copy docs/results-template.csv to start)
//
// The file IS the record. Nothing imports it: loadPerformance() in src/state.mjs lays it
// over state/performance.json on every read, so decide, ready, report and loop all see the
// same numbers and re-reading a post just means editing its line.
//
// A blank cell is ABSENT, never 0. One bad cell rejects the whole file by line number:
// half a file read quietly is worse than none.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './tokens.mjs';

/** Override with FOND_PRIVATE_DIR when the numbers live outside the clone (a cloud run). */
export const PRIVATE_DIR = process.env.FOND_PRIVATE_DIR || path.join(ROOT, 'private');
export const RESULTS_FILE = path.join(PRIVATE_DIR, 'results.csv');

export const TEXT_COLS = { topic: 'title', format: 'format', pillar: 'pillar', angle: 'angle', experiment: 'experiment' };
export const COUNT_COLS = { views: 'views', reach: 'reach', likes: 'likes', comments: 'comments', shares: 'sends',
  saves: 'saves', follows: 'follows', profile: 'profileVisits' };
export const COLUMNS = ['date', 'read', 'platform', 'post', ...Object.keys(TEXT_COLS), 'slot', ...Object.keys(COUNT_COLS)];
export const PLATFORMS = ['instagram', 'tiktok'];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/** performance.json key. Instagram keeps the bare post number every other file already uses;
 *  TikTok gets its own row (it used to overwrite Instagram's); a post with no spec is keyed by what it was. */
export const rowKey = ({ post, platform = 'instagram', publishedAt, title }) =>
  post ? (platform === 'instagram' ? String(post) : `${post}@${platform}`) : `${platform}:${publishedAt}:${slug(title || '')}`;

/** Minimal RFC 4180 reader: quoted cells, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, line = 1, start = 1;
  const endRow = () => { row.push(cell); if (row.some((c) => c.trim())) rows.push({ line: start, cells: row.map((c) => c.trim()) }); row = []; cell = ''; };
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\n') line++;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { endRow(); start = line; }
    else cell += ch;
  }
  if (quoted) throw new Error(`line ${start}: a quoted cell is never closed`);
  endRow();
  return rows;
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

/** CSV text -> { key: row }. Throws one Error listing every problem. */
export function parseResults(text) {
  const [head, ...body] = parseCsv(text);
  if (!head) return {};
  const cols = head.cells.map((c) => c.toLowerCase());
  const errors = [];
  const unknown = cols.filter((c) => !COLUMNS.includes(c));
  if (unknown.length) errors.push(`unknown column(s): ${unknown.join(', ')}. Known: ${COLUMNS.join(', ')}`);
  for (const c of ['date', 'platform']) if (!cols.includes(c)) errors.push(`missing column: ${c}`);
  if (errors.length) throw new Error(`results.csv\n  ${errors.join('\n  ')}`);

  const posts = {};
  for (const { line, cells } of body) {
    const bad = (m) => errors.push(`line ${line}: ${m}`);
    if (cells.length > cols.length) { bad(`${cells.length} cells for ${cols.length} columns (quote a topic that has a comma)`); continue; }
    const get = (c) => cells[cols.indexOf(c)] || '';
    const row = { platform: get('platform').toLowerCase(), publishedAt: get('date') };
    if (!isDate(row.publishedAt)) bad(`date must be YYYY-MM-DD, got "${row.publishedAt}"`);
    if (!PLATFORMS.includes(row.platform)) bad(`platform must be ${PLATFORMS.join(' or ')}, got "${row.platform}"`);
    if (get('read')) {
      if (!isDate(get('read'))) bad(`read must be YYYY-MM-DD, got "${get('read')}"`);
      else if (get('read') < row.publishedAt) bad('read is before the post went out');
      else row.readAt = get('read');
    }
    for (const c of ['post', 'slot']) {
      if (!get(c)) continue;
      if (/^[1-9]\d*$/.test(get(c))) row[c] = Number(get(c)); else bad(`${c} must be a whole number, got "${get(c)}"`);
    }
    for (const [c, k] of Object.entries(TEXT_COLS)) if (get(c)) row[k] = get(c);
    for (const [c, k] of Object.entries(COUNT_COLS)) {
      if (!get(c)) continue;
      if (/^\d+$/.test(get(c))) row[k] = Number(get(c)); else bad(`${c} must be a whole number or blank, got "${get(c)}"`);
    }
    if (!row.post && !row.title) bad('give a post number, or a topic if it has no spec');
    if (row.slot && !row.experiment) bad('slot needs an experiment id');
    const key = rowKey(row);
    if (posts[key]) bad(`second line for ${key}; keep one line per post per platform`);
    posts[key] = row;
  }
  if (errors.length) throw new Error(`results.csv was not read. Fix:\n  ${errors.join('\n  ')}`);
  return posts;
}

/** Rows from the private file; {} when there is none. A malformed file throws, loudly. */
export function loadResults(file = RESULTS_FILE) {
  if (!fs.existsSync(file)) return {};
  return parseResults(fs.readFileSync(file, 'utf8'));
}
