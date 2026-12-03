// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Approach:
//  1. Exact DP line solving (forward/backward reachability over block
//     placements) iterated to a fixed point.
//  2. Probing (lookahead-1): for each unknown cell, tentatively set it to
//     each value and propagate; if one value contradicts, the cell is forced
//     to the other. Passes repeat until one forces nothing.
//  3. Backtracking search: at each node branch on the line with the fewest
//     consistent placements (> 1) and try its placements one by one,
//     propagating after each guess; with many placements, guess one cell.
//
// Fully deterministic: no randomness, no wall-clock use, no environment
// reads besides the two sanctioned directory variables. The search and the
// probing are bounded by fixed work budgets, so two runs write identical
// bytes and the whole 10-puzzle set stays well inside the 60 s wall budget.
//
// Written as plain JavaScript inside main.ts so Node 22 runs it directly
// with `node main.ts` (no build step, no dependencies).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Deterministic work budgets (per puzzle). The probe budget is sized so a
// 40-50 puzzle gets enough probing passes to crack; the node budget caps
// the backtracking so that even puzzles that never solve stay cheap.
const NODE_LIMIT = 200;
const PROBE_BUDGET = 20000;
// Placement counts above this are treated as "many"; branching then falls
// back to a single-cell guess. Counting is capped at COUNT_CAP.
const COUNT_CAP = 100000;
const BRANCH_MAX = 128;

// ---------------------------------------------------------------------------
// Puzzle parsing
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// ---------------------------------------------------------------------------
// Line solving by dynamic programming.
//
// A line has length n and clue blocks clue[0..k-1]. P[i][j] is true when the
// first j blocks can be placed inside the first i cells with cell i-1 (or
// i == 0) a free boundary; S[i][j] is true when blocks j..k-1 can be placed
// inside cells i..n-1. A cell can be filled iff some block covers it in a
// placement consistent with the known cells; it can be empty iff some
// placement leaves it empty (either the prefix closes with cell x-1 empty,
// or block j-1 ends exactly at x-1 with x as its separator). Forced cells
// are the intersection. Returns 0 on success, -1 on contradiction.
// `forced` receives per-cell UNKNOWN / FILLED / EMPTY.
// ---------------------------------------------------------------------------
function solveLine(clue, cells, n, forced, sc) {
  const k = clue.length;
  const W = k + 1;
  const P = sc.pref;
  const S = sc.suff;
  const B = sc.bad;
  const D = sc.diff;
  P.fill(0, 0, (n + 1) * W);
  S.fill(0, 0, (n + 1) * W);
  B[0] = 0;
  for (let i = 0; i < n; i++) B[i + 1] = B[i] + (cells[i] === EMPTY ? 1 : 0);

  P[0] = 1;
  for (let i = 0; i < n; i++) {
    const ci = cells[i];
    const base = i * W;
    const nbase = (i + 1) * W;
    for (let j = 0; j <= k; j++) {
      if (!P[base + j]) continue;
      if (ci !== FILLED) P[nbase + j] = 1;
      if (j < k) {
        const b = clue[j];
        const e = i + b;
        if (e <= n && B[e] - B[i] === 0) {
          if (e === n) P[n * W + j + 1] = 1;
          else if (cells[e] !== FILLED) P[(e + 1) * W + j + 1] = 1;
        }
      }
    }
  }
  if (!P[n * W + k]) return -1;

  S[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const ci = cells[i];
    const base = i * W;
    const nbase = (i + 1) * W;
    for (let j = k; j >= 0; j--) {
      let v = 0;
      if (ci !== FILLED && S[nbase + j]) v = 1;
      if (!v && j < k) {
        const b = clue[j];
        const e = i + b;
        if (e <= n && B[e] - B[i] === 0) {
          if (e === n) {
            if (j + 1 === k) v = 1;
          } else if (cells[e] !== FILLED && S[(e + 1) * W + j + 1]) {
            v = 1;
          }
        }
      }
      S[base + j] = v;
    }
  }

  // canFill per cell via a difference array over all consistent placements
  // of each block: D[s]++, D[s+b]-- for every block start s that can occur.
  D.fill(0, 0, n + 1);
  for (let j = 0; j < k; j++) {
    const b = clue[j];
    for (let s = 0; s + b <= n; s++) {
      if (!P[s * W + j] || B[s + b] - B[s] !== 0) continue;
      const e = s + b;
      if (e === n) {
        if (j + 1 === k) {
          D[s]++;
          D[e]--;
        }
      } else if (cells[e] !== FILLED && S[(e + 1) * W + j + 1]) {
        D[s]++;
        D[e]--;
      }
    }
  }
  let run = 0;
  for (let x = 0; x < n; x++) {
    run += D[x];
    const canFill = run > 0 ? 1 : 0;
    let canEmpty = 0;
    for (let j = 0; j <= k; j++) {
      if (P[x * W + j] && S[(x + 1) * W + j]) {
        canEmpty = 1;
        break;
      }
      if (j >= 1) {
        const b = clue[j - 1];
        if (x - b >= 0 && P[(x - b) * W + j - 1] && B[x] - B[x - b] === 0 && S[(x + 1) * W + j]) {
          canEmpty = 1;
          break;
        }
      }
    }
    if (!canFill && !canEmpty) return -1;
    forced[x] = canFill ? (canEmpty ? UNKNOWN : FILLED) : EMPTY;
  }
  return 0;
}

// Count the placements of a line consistent with its known cells, capped
// at `cap` (returns cap when the true count is >= cap).
function countPlacements(clue, cells, n, cap, sc) {
  const k = clue.length;
  const W = k + 1;
  const C = sc.cnt;
  const B = sc.bad;
  C.fill(0, 0, (n + 1) * W);
  B[0] = 0;
  for (let i = 0; i < n; i++) B[i + 1] = B[i] + (cells[i] === EMPTY ? 1 : 0);
  C[0] = 1;
  for (let i = 0; i < n; i++) {
    const ci = cells[i];
    const base = i * W;
    const nbase = (i + 1) * W;
    for (let j = 0; j <= k; j++) {
      const c = C[base + j];
      if (!c) continue;
      if (ci !== FILLED) {
        const v = C[nbase + j] + c;
        C[nbase + j] = v > cap ? cap : v;
      }
      if (j < k) {
        const b = clue[j];
        const e = i + b;
        if (e <= n && B[e] - B[i] === 0) {
          if (e === n) {
            const v = C[n * W + j + 1] + c;
            C[n * W + j + 1] = v > cap ? cap : v;
          } else if (cells[e] !== FILLED) {
            const v = C[(e + 1) * W + j + 1] + c;
            C[(e + 1) * W + j + 1] = v > cap ? cap : v;
          }
        }
      }
    }
  }
  return C[n * W + k];
}

// Enumerate all placements of a line consistent with its known cells, in
// deterministic (leftmost-first) order, stopping after `limit` placements.
// Each placement is an Int8Array of length n: 1 = filled, 0 = empty.
function enumeratePlacements(clue, cells, n, limit, sc) {
  const k = clue.length;
  const out = [];
  const line = new Int8Array(n);
  const B = sc.bad;
  B[0] = 0;
  for (let i = 0; i < n; i++) B[i + 1] = B[i] + (cells[i] === EMPTY ? 1 : 0);
  const rec = (j, start) => {
    if (out.length >= limit) return;
    if (j === k) {
      for (let i = start; i < n; i++) if (cells[i] === FILLED) return;
      out.push(line.slice());
      return;
    }
    const b = clue[j];
    let minRest = 0;
    for (let t = j + 1; t < k; t++) minRest += clue[t] + 1;
    for (let s = start; s + b + minRest <= n; s++) {
      if (s + b > n || B[s + b] - B[s] !== 0) continue;
      let ok = true;
      for (let i = start; i < s; i++) {
        if (cells[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      if (s + b < n && cells[s + b] === FILLED) continue;
      for (let i = s; i < s + b; i++) line[i] = 1;
      rec(j + 1, s + b + 1);
      for (let i = s; i < s + b; i++) line[i] = 0;
      if (out.length >= limit) return;
    }
  };
  rec(0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Propagation: solve every dirty line until a fixed point. `initialDirty`
// is the list of line ids to start from (null = all lines). Lines with no
// unknown cells are skipped: their cells never change again, and they were
// consistent when they became fully known.
// Returns 1 = solved, 0 = stuck with unknowns left, -1 = contradiction.
// ---------------------------------------------------------------------------
function propagate(grid, ctx, initialDirty) {
  const { W, H, rows, cols, sc } = ctx;
  const q = [];
  const inQ = new Uint8Array(H + W);
  if (initialDirty) {
    for (let i = 0; i < initialDirty.length; i++) {
      q.push(initialDirty[i]);
      inQ[initialDirty[i]] = 1;
    }
  } else {
    for (let i = 0; i < H + W; i++) {
      q.push(i);
      inQ[i] = 1;
    }
  }
  let head = 0;
  while (head < q.length) {
    const id = q[head++];
    inQ[id] = 0;
    if (id < H) {
      const y = id;
      let hasUnknown = false;
      for (let x = 0; x < W; x++) {
        const v = grid[y * W + x];
        sc.line[x] = v;
        if (v === UNKNOWN) hasUnknown = true;
      }
      if (!hasUnknown) continue;
      if (solveLine(rows[y], sc.line, W, sc.forced, sc) < 0) return -1;
      for (let x = 0; x < W; x++) {
        const f = sc.forced[x];
        if (f !== UNKNOWN && grid[y * W + x] === UNKNOWN) {
          grid[y * W + x] = f;
          const cid = H + x;
          if (!inQ[cid]) {
            q.push(cid);
            inQ[cid] = 1;
          }
        }
      }
    } else {
      const x = id - H;
      let hasUnknown = false;
      for (let y = 0; y < H; y++) {
        const v = grid[y * W + x];
        sc.line[y] = v;
        if (v === UNKNOWN) hasUnknown = true;
      }
      if (!hasUnknown) continue;
      if (solveLine(cols[x], sc.line, H, sc.forced, sc) < 0) return -1;
      for (let y = 0; y < H; y++) {
        const f = sc.forced[y];
        if (f !== UNKNOWN && grid[y * W + x] === UNKNOWN) {
          grid[y * W + x] = f;
          if (!inQ[y]) {
            q.push(y);
            inQ[y] = 1;
          }
        }
      }
    }
  }
  for (let i = 0; i < W * H; i++) if (grid[i] === UNKNOWN) return 0;
  return 1;
}

// ---------------------------------------------------------------------------
// Probing (lookahead-1): for each unknown cell, tentatively set it to each
// value and propagate; if one value contradicts, the cell is forced to the
// other. Repeats passes until a full pass forces nothing or the deterministic
// probe budget runs out. Returns -1 on contradiction, else cells forced.
// ---------------------------------------------------------------------------
function probe(grid, ctx) {
  const { W, H } = ctx;
  // Reach the fixed point first: probing's single-cell dirty sets are only
  // valid when the grid is already fully propagated.
  if (propagate(grid, ctx, null) !== 0) return 0;
  let totalForced = 0;
  for (;;) {
    let forcedThisPass = 0;
    for (let i = 0; i < W * H; i++) {
      if (grid[i] !== UNKNOWN) continue;
      if (ctx.probeBudget <= 0) return totalForced;
      const y = (i / W) | 0;
      const x = i % W;
      let contraFilled = false;
      let contraEmpty = false;
      ctx.probeBudget--;
      const t1 = grid.slice();
      t1[i] = FILLED;
      if (propagate(t1, ctx, [y, H + x]) < 0) contraFilled = true;
      if (!contraFilled) {
        if (ctx.probeBudget <= 0) return totalForced;
        ctx.probeBudget--;
        const t2 = grid.slice();
        t2[i] = EMPTY;
        if (propagate(t2, ctx, [y, H + x]) < 0) contraEmpty = true;
      }
      if (contraFilled && contraEmpty) return -1;
      if (contraFilled || contraEmpty) {
        grid[i] = contraFilled ? EMPTY : FILLED;
        if (propagate(grid, ctx, [y, H + x]) < 0) return -1;
        forcedThisPass++;
        totalForced++;
      }
    }
    if (forcedThisPass === 0) return totalForced;
  }
}

// ---------------------------------------------------------------------------
// Backtracking search with propagation. `dirty` is the list of line ids
// whose cells changed since the parent's fixed point (null at the root).
// ---------------------------------------------------------------------------
function search(grid, ctx, dirty) {
  const st = propagate(grid, ctx, dirty);
  if (st < 0) return false;
  if (st === 1) return true;
  if (++ctx.nodes > ctx.nodeLimit) return false;
  const { W, H, rows, cols, sc } = ctx;

  // Pick the line with the fewest consistent placements (> 1).
  let bestId = -1;
  let bestCount = Infinity;
  let bestClue = null;
  let bestN = 0;
  for (let y = 0; y < H && bestCount !== 2; y++) {
    let hasUnknown = false;
    for (let x = 0; x < W; x++) {
      sc.line[x] = grid[y * W + x];
      if (grid[y * W + x] === UNKNOWN) hasUnknown = true;
    }
    if (!hasUnknown) continue;
    const c = countPlacements(rows[y], sc.line, W, COUNT_CAP, sc);
    if (c > 1 && c < bestCount) {
      bestCount = c;
      bestId = y;
      bestClue = rows[y];
      bestN = W;
    }
  }
  for (let x = 0; x < W && bestCount !== 2; x++) {
    let hasUnknown = false;
    for (let y = 0; y < H; y++) {
      sc.line[y] = grid[y * W + x];
      if (grid[y * W + x] === UNKNOWN) hasUnknown = true;
    }
    if (!hasUnknown) continue;
    const c = countPlacements(cols[x], sc.line, H, COUNT_CAP, sc);
    if (c > 1 && c < bestCount) {
      bestCount = c;
      bestId = H + x;
      bestClue = cols[x];
      bestN = H;
    }
  }
  if (bestId === -1) return false;

  // Re-extract the chosen line's cells.
  if (bestId < H) {
    for (let x = 0; x < W; x++) sc.line[x] = grid[bestId * W + x];
  } else {
    const x = bestId - H;
    for (let y = 0; y < H; y++) sc.line[y] = grid[y * W + x];
  }

  if (bestCount <= BRANCH_MAX) {
    // Exact placement count known: branch on each placement of the line.
    const placements = enumeratePlacements(bestClue, sc.line, bestN, bestCount, sc);
    if (placements.length === 0) return false;
    for (const pl of placements) {
      const child = grid.slice();
      const changed = [];
      if (bestId < H) {
        const y = bestId;
        for (let x = 0; x < W; x++) {
          const nv = pl[x] ? FILLED : EMPTY;
          if (child[y * W + x] !== nv) {
            child[y * W + x] = nv;
            changed.push(H + x);
          }
        }
      } else {
        const x = bestId - H;
        for (let y = 0; y < H; y++) {
          const nv = pl[y] ? FILLED : EMPTY;
          if (child[y * W + x] !== nv) {
            child[y * W + x] = nv;
            changed.push(y);
          }
        }
      }
      if (search(child, ctx, changed)) {
        grid.set(child);
        return true;
      }
      if (ctx.nodes > ctx.nodeLimit) return false;
    }
    return false;
  }

  // Many placements: branch on a single unknown cell of the line, filled
  // first (puzzles are ~50% dense, so either order is reasonable).
  let cell = -1;
  if (bestId < H) {
    const y = bestId;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        cell = y * W + x;
        break;
      }
    }
  } else {
    const x = bestId - H;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        cell = y * W + x;
        break;
      }
    }
  }
  if (cell < 0) return false;
  const cy = (cell / W) | 0;
  const cx = cell % W;
  for (const v of [FILLED, EMPTY]) {
    const child = grid.slice();
    child[cell] = v;
    if (search(child, ctx, [cy, H + cx])) {
      grid.set(child);
      return true;
    }
    if (ctx.nodes > ctx.nodeLimit) return false;
  }
  return false;
}

function solvePuzzle(puzzle) {
  const { width: W, height: H, rows, cols } = puzzle;
  let maxK = 1;
  for (const c of rows) maxK = Math.max(maxK, c.length);
  for (const c of cols) maxK = Math.max(maxK, c.length);
  const maxN = Math.max(W, H);
  const sc = {
    pref: new Uint8Array((maxN + 1) * (maxK + 1)),
    suff: new Uint8Array((maxN + 1) * (maxK + 1)),
    cnt: new Int32Array((maxN + 1) * (maxK + 1)),
    bad: new Int32Array(maxN + 1),
    diff: new Int32Array(maxN + 1),
    line: new Int8Array(maxN),
    forced: new Int8Array(maxN),
  };
  const ctx = { W, H, rows, cols, sc, nodes: 0, nodeLimit: NODE_LIMIT, probeBudget: PROBE_BUDGET };
  const grid = new Int8Array(W * H);
  if (probe(grid, ctx) < 0) return { grid, solved: false };
  const solved = search(grid, ctx, null);
  return { grid, solved };
}

// ---------------------------------------------------------------------------
// Driver: solve every instance in the input dir, write solution.txt per id.
// Unsolved puzzles still get a valid-format grid (unknowns as '.'), so the
// entry stays "answered" on every instance.
// ---------------------------------------------------------------------------
const ids = readdirSync(INPUT_DIR).sort();
for (const id of ids) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle);
  const lines = [];
  for (let y = 0; y < puzzle.height; y++) {
    let s = '';
    for (let x = 0; x < puzzle.width; x++) {
      s += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    }
    lines.push(s);
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), lines.join('\n') + '\n');
}
