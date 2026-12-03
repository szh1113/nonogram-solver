[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/szh1113/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/szh1113/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A from-scratch nonogram (paint-by-numbers) solver in a single file, no
dependencies. It reads `/input/<id>/puzzle.txt` for every instance in the
set and writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line
per row). Node 22 runs it directly as `node main.ts`.

## Algorithm

**Exact line solving.** Each row and column is solved by dynamic
programming: forward/backward reachability tables over the clue's block
placements give, for every cell, whether it can be filled and whether it
can be empty in some placement consistent with the known cells. The
intersection is the forced cells. Lines are iterated to a fixed point
through a dirty queue, so only lines touched by a new cell are re-solved.

**Probing (lookahead-1).** After line solving stalls, every unknown cell
is tried both ways with propagation; if one value contradicts, the cell is
forced to the other. Passes repeat until one forces nothing. This is what
cracks the 40–50 puzzles, where line solving alone leaves almost every
cell unknown.

**Backtracking search.** When probing stalls, the solver branches on the
line with the fewest consistent placements and tries its placements one by
one (or a single cell when a line has many placements), propagating after
each guess.

**Determinism and budget.** No randomness, no wall-clock use, no
environment reads besides `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`.
The search and the probing are bounded by fixed work budgets (500 nodes,
20000 probe propagations per puzzle), so two runs write identical bytes
and the whole 10-puzzle set finishes well inside the 60-second wall
budget. Puzzles that are not solved still get a valid-format grid
(unknowns as `.`), so every instance stays answered.

## Local practice results

On the kit's practice set (checked with the kit's own checker), the
solver scores **600,000 / 1,000,000**: it solves all six puzzles up to
49 a side (i001–i006), in about 18 seconds total for the set. The four
60–70 puzzles (i007–i010) are extremely loose — line solving determines
only a handful of their cells and their lines have over 100,000
placements each — and are left answered but unsolved. The house baseline
(line-guess 1.0.0) scores 200,000 on the same set.

## License

MIT — see [LICENSE](LICENSE).
