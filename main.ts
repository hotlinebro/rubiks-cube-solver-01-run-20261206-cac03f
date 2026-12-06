// main.ts — entrypoint: reads every /input/<id>/cube.txt, writes
// /output/<id>/solution.txt. Node 22, erasable syntax only (plain JS here).
// Deterministic: the solver budgets by node count, never by the clock.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { Solver } from './solver.mjs';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Node budget per cube across all axis/inverse variants. Measured on the
// dev machine (2026-12-06): the whole practice set of 10 cubes takes ~18 s
// wall, score 706600, and two runs write byte-identical output. Kept at
// 25M to leave ample margin under the 60 s wall for a harder set on a
// slower box (the budget is node counts, never the clock).
const PER_CUBE_NODES = 25000000;

const solver = new Solver();
const ids = readdirSync(INPUT).filter((d) => /^i\d{3}$/.test(d)).sort();
for (const id of ids) {
  const facelets = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
  const cube = Cube.fromFacelets(facelets);
  let sol = null;
  if (cube) {
    sol = solver.solveOne(cube, PER_CUBE_NODES);
    if (!sol) sol = solver.twoPhase(cube, 20000000, 25);
  }
  if (sol && cube) {
    const check = cube.clone().apply(sol);
    if (!check.isSolved()) console.error('verify failed ' + id);
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(
    join(OUTPUT, id, 'solution.txt'),
    sol ? sol.map(moveName).join(' ') + '\n' : '',
  );
}
