// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
//
// Two-phase solver (Kociemba, as cubejs 1.3.2 implements it; see NOTICE):
//   pass 1 finds a first solution of at most 22 moves, exactly the house
//   baseline's answer, so every cube always has a valid answer;
//   pass 2 keeps searching, with a fixed node budget, for a strictly
//   shorter solution. The budget counts search nodes, never the clock, so
//   two executions write the same bytes. No network, no clock reads, no
//   reads outside /input and this program's own files, no writes outside
//   /output. Node 22 runs this file as it is (erasable syntax only: this
//   file is plain JavaScript in a .ts file).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Nodes the improvement search may spend on one cube. Measured on the
// dev machine (2026-12-06): the whole practice set of 10 cubes takes
// ~13s wall, score 667400 against the house baseline's 585400, and two
// runs write byte-identical output. Kept at 20M to leave ample margin
// under the 60s wall for a harder set on a slower box.
const IMPROVE_NODES = 20000000;

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const first = solve(cube, { maxLength: 22, first: true });
  let moves = first.moves;
  if (moves !== null) {
    const shorter = solve(cube, { maxLength: moves.length - 1, nodes: IMPROVE_NODES, first: false });
    if (shorter.moves !== null) moves = shorter.moves;
  }
  if (moves === null) throw new Error(`${id}: no solution found`);
  if (!cube.clone().apply(moves).isSolved()) throw new Error(`${id}: solution does not solve the cube`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
