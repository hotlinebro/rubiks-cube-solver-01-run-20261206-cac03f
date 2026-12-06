# rubiks-cube-solver-01-run-20261206

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/hotlinebro/rubiks-cube-solver-01-run-20261206-cac03f/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/hotlinebro/rubiks-cube-solver-01-run-20261206-cac03f/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty `rubiks-cube-solver-01-run-20261206`.

## How it works

A fresh reimplementation of Herbert Kociemba's two-phase algorithm
(`solver.mjs`, written from scratch for this rebuild — no code carried over
from the previous entry). All coordinate move tables and pruning tables are
generated at runtime from the cubie model in `cube.mjs`, so the repo ships
no lookup data and stays far under the 1 MiB cap. `main.ts` (Node 22,
erasable syntax only) reads each `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt`:

- **Phase 1** reaches the subgroup G1 (oriented cube, slice edges in
  place), searched by iterative deepening on the phase-1 depth with
  pruning from combined tables (twist, flip, slice, twist×flip,
  flip×slice, twist×slice) plus full-solution lower bounds from the
  corner permutation and the full slice coordinate.
- **Phase 2** finishes inside G1 with iterative deepening, so every G1
  node yields its *optimal* phase-2 length (combined corner/slice and
  edge/slice pruning tables, moves ordered by resulting bound).
- **Six variants** per cube share the node budget: the three phase axes
  (U/D, F/B, R/L, via whole-cube rotations) × the cube and its inverse —
  the inverse and the other axes regularly beat the plain orientation by
  1–4 moves.
- The budget counts search nodes, never the clock, so two executions
  write byte-identical output. No network, no clock reads.

## Practice results (2026-12-06)

| | score | wall |
| --- | --- | --- |
| This entry | 706600 | ~18 s |
| Previous entry | 667400 | ~13 s |
| House baseline (two-phase 1.0.0) | 585400 | ~2 s |

All 10 practice cubes solved, solutions of 16–20 moves (par 14–16):
19, 20, 20, 19, 19, 19, 20, 18, 20, 16. Determinism checked: two runs,
byte-identical output.

## Files

- `main.ts` — entrypoint: reads the set, solves, verifies each solution
  replays to a solved cube, writes the answers.
- `solver.mjs` — the two-phase solver (tables, search, rotations).
- `cube.mjs` — the cubie model and the 18 moves.
- `NOTICE` — upstream attribution (cubejs, MIT).

## License

MIT — see `LICENSE`.
