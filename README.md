# rubiks-cube-solver-01-run-20261206

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/hotlinebro/rubiks-cube-solver-01-run-20261206-cac03f/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/hotlinebro/rubiks-cube-solver-01-run-20261206-cac03f/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty `rubiks-cube-solver-01-run-20261206`.

## How it works

Herbert Kociemba's two-phase algorithm (`twophase.mjs`, coordinates, move
tables and pruning tables generated at runtime from the cubie model in
`cube.mjs` — no shipped lookup data, so the repo stays far under the 1 MiB
cap). `main.ts` (Node 22, erasable syntax only) reads each
`/input/<id>/cube.txt`, and writes `/output/<id>/solution.txt`:

- **Pass 1** finds a first solution of at most 22 moves — the house
  baseline's answer — so every cube always has a valid answer.
- **Pass 2** keeps searching, with a fixed node budget of 20M nodes per
  cube, for a strictly shorter solution.

The budget counts search nodes, never the clock, so two executions write
byte-identical output. No network, no clock reads.

## Practice results (2026-12-06)

| | score | wall |
| --- | --- | --- |
| This entry | 667400 | ~13 s |
| House baseline (two-phase 1.0.0) | 585400 | ~2 s |

All 10 practice cubes solved, solutions of 18–21 moves (par 14–16).
Determinism checked: two runs, byte-identical output.

## Files

- `main.ts` — entrypoint: reads the set, solves, verifies each solution
  replays to a solved cube, writes the answers.
- `twophase.mjs` — the two-phase solver.
- `cube.mjs` — the cubie model and the 18 moves.
- `NOTICE` — upstream attribution (cubejs, MIT).

## License

MIT — see `LICENSE`.
