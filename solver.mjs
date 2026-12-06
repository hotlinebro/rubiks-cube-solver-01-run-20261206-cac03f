// solver.mjs — fresh two-phase Rubik's Cube solver, written for this rebuild.
// Herbert Kociemba's two-phase algorithm, reimplemented from the cubie model:
//   phase 1 reaches the subgroup G1 (oriented cube, slice edges in place),
//   phase 2 solves inside G1 with only U/D quarter turns and half turns.
// All coordinate move tables and pruning tables are generated at runtime
// from the move definitions in cube.mjs, so the repo ships no lookup data.
// Search is budgeted by NODE COUNT, never by the clock, so two executions
// write byte-identical output. No clock reads, no randomness, no environment.
import { Cube, FACES } from './cube.mjs';

/** Phase-2 moves (indices into the 18 moves): U U2 U' D D2 D' R2 L2 F2 B2. */
export const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Binomial coefficients C(n,k) for n <= 12.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  if (n > 0) CNK[n][n] = 1;
  for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const Cnk = (n, k) => (k < 0 || k > n ? 0 : CNK[n][k]);

// ---------------------------------------------------------------------------
// Coordinate encode / decode (scratch arrays, no allocation in hot paths)
// ---------------------------------------------------------------------------
const _lehAv = new Uint8Array(8);
function lehmerEncode(perm) {
  const n = perm.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
function lehmerDecodeInto(idx, n, out) {
  for (let i = 0; i < n; i++) _lehAv[i] = i;
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rem / f) | 0;
    out[i] = _lehAv[q];
    for (let j = q; j < n - 1 - i; j++) _lehAv[j] = _lehAv[j + 1];
    rem -= q * f;
  }
  return out;
}
// Corner twist: co[0..6] base 3 (co[7] is forced by the twist sum).
function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function twistDecodeInto(t, co) {
  let v = t;
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = v % 3; s += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
// Edge flip: eo[0..10] base 2 (eo[11] is forced by parity).
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
function flipDecodeInto(f, eo) {
  let v = f;
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = v & 1; s += eo[i]; v >>= 1; }
  eo[11] = s & 1;
  return eo;
}
// Slice positions: the 4 positions holding slice edges (ep values 8..11).
// Numbered so the SOLVED positions {8,9,10,11} encode to 0: coord = 494 - raw,
// where raw = C(p0,1)+C(p1,2)+C(p2,3)+C(p3,4) (494 is raw for {8,9,10,11}).
function slicePosOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return 494 - (Cnk(p[0], 1) + Cnk(p[1], 2) + Cnk(p[2], 3) + Cnk(p[3], 4));
}
function slicePosDecodeInto(s, p) {
  let rem = 494 - s;
  for (let k = 3; k >= 0; k--) {
    let pp = k;
    while (Cnk(pp + 1, k + 1) <= rem) pp++;
    p[k] = pp;
    rem -= Cnk(pp, k + 1);
  }
  return p;
}
// Slice permutation: order of the 4 slice edges in position order, Lehmer 0..23.
function slicePermOf(ep) {
  const vals = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) vals.push(ep[i] - 8);
  return lehmerEncode(vals);
}

// ---------------------------------------------------------------------------
// Move tables (Uint16Array, row-major [coord * 18 + move])
// ---------------------------------------------------------------------------
function buildTables() {
  // Cubie transform of each of the 18 moves, from the Cube class.
  const MT = [];
  for (let m = 0; m < 18; m++) {
    const c = new Cube();
    c.turn(m);
    MT.push({ cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() });
  }

  const co = new Array(8), nco = new Array(8);
  const eo = new Array(12), neo = new Array(12);
  const cp = new Array(8), ncp = new Array(8);
  const ep = new Array(12), nep = new Array(12);
  const pos = new Array(4), npos = [];
  const perm = new Array(4);

  // twist: 2187 x 18
  const twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    twistDecodeInto(t, co);
    for (let m = 0; m < 18; m++) {
      const tm = MT[m];
      for (let i = 0; i < 8; i++) nco[i] = (co[tm.cp[i]] + tm.co[i]) % 3;
      twistMove[t * 18 + m] = twistOf(nco);
    }
  }
  // flip: 2048 x 18
  const flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    flipDecodeInto(f, eo);
    for (let m = 0; m < 18; m++) {
      const tm = MT[m];
      for (let i = 0; i < 12; i++) neo[i] = (eo[tm.ep[i]] + tm.eo[i]) % 2;
      flipMove[f * 18 + m] = flipOf(neo);
    }
  }
  // slice positions: 495 x 18
  const slicePosMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    slicePosDecodeInto(s, pos);
    // ep with slice edges at pos (in order 8..11), UD edges filling the rest.
    let u = 0;
    for (let i = 0; i < 12; i++) ep[i] = -1;
    for (let k = 0; k < 4; k++) ep[pos[k]] = 8 + k;
    for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = u++;
    for (let m = 0; m < 18; m++) {
      const tm = MT[m];
      npos.length = 0;
      for (let i = 0; i < 12; i++) if (ep[tm.ep[i]] >= 8) npos.push(i);
      slicePosMove[s * 18 + m] =
        494 - (Cnk(npos[0], 1) + Cnk(npos[1], 2) + Cnk(npos[2], 3) + Cnk(npos[3], 4));
    }
  }
  // full slice coordinate (positions x permutation): 11880 x 18
  const sliceMove = new Uint16Array(11880 * 18);
  for (let s = 0; s < 11880; s++) {
    const sp = (s / 24) | 0;
    slicePosDecodeInto(sp, pos);
    lehmerDecodeInto(s % 24, 4, perm);
    let u = 0;
    for (let i = 0; i < 12; i++) ep[i] = -1;
    for (let k = 0; k < 4; k++) ep[pos[k]] = 8 + perm[k];
    for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = u++;
    for (let m = 0; m < 18; m++) {
      const tm = MT[m];
      for (let i = 0; i < 12; i++) nep[i] = ep[tm.ep[i]];
      sliceMove[s * 18 + m] = slicePosOf(nep) * 24 + slicePermOf(nep);
    }
  }
  // corner permutation: 40320 x 18
  const cpMove = new Uint16Array(40320 * 18);
  for (let p = 0; p < 40320; p++) {
    lehmerDecodeInto(p, 8, cp);
    for (let m = 0; m < 18; m++) {
      const tm = MT[m];
      for (let i = 0; i < 8; i++) ncp[i] = cp[tm.cp[i]];
      cpMove[p * 18 + m] = lehmerEncode(ncp);
    }
  }
  // UD-edge permutation (phase-2 only): 40320 x 10
  const epUDMove = new Uint16Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    lehmerDecodeInto(p, 8, cp);
    for (let i = 0; i < 8; i++) ep[i] = cp[i];
    for (let i = 8; i < 12; i++) ep[i] = i;
    for (let mi = 0; mi < 10; mi++) {
      const tm = MT[P2_MOVES[mi]];
      for (let i = 0; i < 12; i++) nep[i] = ep[tm.ep[i]];
      let idx = 0;
      for (let i = 0; i < 8; i++) {
        let c = 0;
        for (let j = i + 1; j < 8; j++) if (nep[j] < nep[i]) c++;
        idx = idx * (8 - i) + c;
      }
      epUDMove[p * 10 + mi] = idx;
    }
  }
  // slice-edge permutation under phase-2 moves: 24 x 10
  const slicePermMove = new Uint16Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    for (let mi = 0; mi < 10; mi++) {
      const ns = sliceMove[p * 18 + P2_MOVES[mi]];
      slicePermMove[p * 10 + mi] = ns % 24;
    }
  }

  // Edge permutation per move (for the optimal search): epMove[m*12+i] is the
  // source position of the edge that lands at position i under move m.
  const epMove = new Uint8Array(18 * 12);
  for (let m = 0; m < 18; m++) for (let i = 0; i < 12; i++) epMove[m * 12 + i] = MT[m].ep[i];

  // ---- pruning tables (BFS distances from solved) ----
  const bfs = (trans, n, nMoves) => {
    const dist = new Int8Array(n).fill(-1);
    const q = new Int32Array(n);
    let qh = 0, qt = 0;
    dist[0] = 0;
    q[qt++] = 0;
    while (qh < qt) {
      const s = q[qh++];
      const d = dist[s] + 1;
      const base = s * nMoves;
      for (let mi = 0; mi < nMoves; mi++) {
        const ns = trans[base + mi];
        if (dist[ns] < 0) { dist[ns] = d; q[qt++] = ns; }
      }
    }
    return dist;
  };
  // Combined (flip, slicePos): state = flip*495 + slicePos, 18 moves.
  const bfsCombined18 = (t1, n1, t2, n2) => {
    const n = n1 * n2;
    const dist = new Int8Array(n).fill(-1);
    const q = new Int32Array(n);
    let qh = 0, qt = 0;
    dist[0] = 0;
    q[qt++] = 0;
    while (qh < qt) {
      const s = q[qh++];
      const a = (s / n2) | 0, b = s % n2;
      const d = dist[s] + 1;
      for (let m = 0; m < 18; m++) {
        const ns = t1[a * 18 + m] * n2 + t2[b * 18 + m];
        if (dist[ns] < 0) { dist[ns] = d; q[qt++] = ns; }
      }
    }
    return dist;
  };
  // Combined phase-2 (perm, slicePerm): state = perm*24 + sp, 10 moves.
  // permMove is indexed [perm * permStride + moveIndex], where moveIndex is
  // the GLOBAL move number when globalMoves is given, else the phase-2 index.
  const bfsCombinedP2 = (permMove, permStride, globalMoves) => {
    const n = 40320 * 24;
    const dist = new Int8Array(n).fill(-1);
    const q = new Int32Array(n);
    let qh = 0, qt = 0;
    dist[0] = 0;
    q[qt++] = 0;
    while (qh < qt) {
      const s = q[qh++];
      const a = (s / 24) | 0, b = s % 24;
      const d = dist[s] + 1;
      for (let mi = 0; mi < 10; mi++) {
        const mv = globalMoves ? globalMoves[mi] : mi;
        const ns = permMove[a * permStride + mv] * 24 + slicePermMove[b * 10 + mi];
        if (dist[ns] < 0) { dist[ns] = d; q[qt++] = ns; }
      }
    }
    return dist;
  };

  const twistPrune = bfs(twistMove, 2187, 18);
  const flipPrune = bfs(flipMove, 2048, 18);
  const flipSlicePrune = bfsCombined18(flipMove, 2048, slicePosMove, 495);
  const twistSlicePrune = bfsCombined18(twistMove, 2187, slicePosMove, 495);
  // Combined (twist, flip): 2187*2048 states — the strongest cheap heuristic
  // for the optimal search (max depth ~13).
  const twistFlipPrune = bfsCombined18(twistMove, 2187, flipMove, 2048);
  const cpPrune = bfs(cpMove, 40320, 18);
  // Full slice coordinate (positions x permutation): a lower bound on the
  // whole remaining solution, usable inside phase 1 as well.
  const slicePrune = bfs(sliceMove, 11880, 18);
  const cpSlicePrune = bfsCombinedP2(cpMove, 18, P2_MOVES); // cpMove indexed by global move
  const epSlicePrune = bfsCombinedP2(epUDMove, 10, null);
  return {
    twistMove, flipMove, slicePosMove, sliceMove, cpMove, epUDMove, slicePermMove,
    epMove,
    twistPrune, flipPrune, flipSlicePrune, twistSlicePrune, twistFlipPrune, cpPrune,
    slicePrune,
    cpSlicePrune, epSlicePrune,
  };
}

// ---------------------------------------------------------------------------
// Move-list helpers
// ---------------------------------------------------------------------------
/** Merge adjacent same-face moves (U U -> U2, U U' -> cancel). */
export function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0, q = (m % 3) + 1;
    const top = out[out.length - 1];
    if (top && top.face === face) {
      top.q = (top.q + q) % 4;
      if (top.q === 0) out.pop();
    } else out.push({ face, q });
  }
  return out.map((o) => o.face * 3 + (o.q - 1));
}
function invertMoves(moves) {
  return moves.slice().reverse().map((m) => {
    const face = (m / 3) | 0, pow = m % 3;
    return face * 3 + (pow === 1 ? 1 : pow === 0 ? 2 : 0);
  });
}
function invertCube(c) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, via 3D facelet coordinates.
// Facelet (face, n) with n 1..9 row-major as seen from outside:
//   U: (col-1, +1, row-1)   D: (col-1, -1, 1-row)
//   F: (col-1, 1-row, +1)   R: (+1, 1-row, 1-col)
//   L: (-1, 1-row, col-1)   B: (1-col, 1-row, -1)
// Verified against CORNER_FACELET anchors in cube.mjs (U9/R1/F3 = URF, ...).
// ---------------------------------------------------------------------------
const FACE_NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletPos(face, n) {
  const row = ((n - 1) / 3) | 0, col = (n - 1) % 3;
  switch (face) {
    case 0: return [col - 1, 1, row - 1];
    case 1: return [1, 1 - row, 1 - col];
    case 2: return [col - 1, 1 - row, 1];
    case 3: return [col - 1, -1, 1 - row];
    case 4: return [-1, 1 - row, col - 1];
    default: return [1 - col, 1 - row, -1];
  }
}
const POS_INDEX = new Map();
for (let f = 0; f < 6; f++) for (let n = 1; n <= 9; n++) {
  const [x, y, z] = faceletPos(f, n);
  const [nx, ny, nz] = FACE_NORMALS[f];
  POS_INDEX.set(`${x},${y},${z},${nx},${ny},${nz}`, f * 9 + (n - 1));
}
function applyMat(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}
function rotateFacelets(s, M) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const f = (i / 9) | 0, n = (i % 9) + 1;
    const p2 = applyMat(M, faceletPos(f, n));
    const n2 = applyMat(M, FACE_NORMALS[f]);
    const j = POS_INDEX.get(`${p2[0]},${p2[1]},${p2[2]},${n2[0]},${n2[1]},${n2[2]}`);
    out[j] = s[i];
  }
  return out.join('');
}
function faceFromNormal(nv) {
  return FACE_NORMALS.findIndex((n) => n[0] === nv[0] && n[1] === nv[1] && n[2] === nv[2]);
}
/**
 * The cube rotated by M, expressed in the rotated frame: rotate the facelets
 * spatially, then relabel the letters so the centres read U,R,F,D,L,B again
 * (old face letter L becomes the face M carries L's centre to). Without the
 * relabel, fromFacelets rejects the string (moved centres).
 */
function rotateCubeFacelets(s, M) {
  const rot = rotateFacelets(s, M);
  const map = {};
  for (let f = 0; f < 6; f++) {
    map[FACES[f]] = FACES[faceFromNormal(applyMat(M, FACE_NORMALS[f]))];
  }
  return rot.split('').map((ch) => map[ch]).join('');
}
// Rotation about the x axis by +90 deg: U -> F (phase axis U/D becomes F/B).
const ROT_X = [[1, 0, 0], [0, 0, -1], [0, 1, 0]];
const ROT_X_INV = [[1, 0, 0], [0, 0, 1], [0, -1, 0]];
// Rotation about the z axis by +90 deg: U -> L (phase axis U/D becomes L/R).
const ROT_Z = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
const ROT_Z_INV = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
const VARIANTS = [
  { name: 'id', rot: null, rotInv: null, inv: false },
  { name: 'id-inv', rot: null, rotInv: null, inv: true },
  { name: 'x', rot: ROT_X, rotInv: ROT_X_INV, inv: false },
  { name: 'x-inv', rot: ROT_X, rotInv: ROT_X_INV, inv: true },
  { name: 'z', rot: ROT_Z, rotInv: ROT_Z_INV, inv: false },
  { name: 'z-inv', rot: ROT_Z, rotInv: ROT_Z_INV, inv: true },
];

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------
export class Solver {
  constructor() {
    const T = buildTables();
    Object.assign(this, T);
    this.nodes = 0;
    this.nodeLimit = 0;
    this.over = false;
    this.best = null;
    this.bestLen = 23;
    this.p1 = new Int8Array(14);
    this.p1Len = 0;
    this.maxD1 = 12;
    this.p2 = new Int8Array(24);
    this._cand = Array.from({ length: 24 }, () => new Array(10));
    this._cand1 = Array.from({ length: 13 }, () => new Array(18));
    this.startCube = null;
  }

  // Phase-2 coords of the cube reached by the first `depth` phase-1 moves.
  phase2Coords(depth) {
    const c = this.startCube.clone();
    for (let i = 0; i < depth; i++) c.turn(this.p1[i]);
    return {
      cp: lehmerEncode(c.cp),
      ep: lehmerEncode(c.ep.slice(0, 8)),
      sp: lehmerEncode([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]),
    };
  }

  recordPhase2(depth2) {
    const moves = [];
    for (let i = 0; i < this.p1Len; i++) moves.push(this.p1[i]);
    for (let i = 0; i < depth2; i++) moves.push(this.p2[i]);
    const merged = mergeMoves(moves);
    if (merged.length < this.bestLen) {
      this.best = merged;
      this.bestLen = merged.length;
    }
  }

  phase2(cp, ep, sp, depth, limit, lastFace) {
    if (this.over) return false;
    if (cp === 0 && ep === 0 && sp === 0) {
      this.recordPhase2(depth);
      return true;
    }
    if (depth >= limit) return false;
    const h = Math.max(this.cpSlicePrune[cp * 24 + sp], this.epSlicePrune[ep * 24 + sp]);
    if (depth + h > limit) return false;
    // Candidates ordered by resulting phase-2 lower bound (most promising
    // first); ties broken by move number so the order is deterministic.
    // Per-depth storage: recursion must not clobber its parent's list.
    const cand = this._cand[depth];
    let nc = 0;
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (face === OPP[lastFace] && face < lastFace) continue;
      const ncp = this.cpMove[cp * 18 + m];
      const nep = this.epUDMove[ep * 10 + mi];
      const nsp = this.slicePermMove[sp * 10 + mi];
      const h2 = Math.max(this.cpSlicePrune[ncp * 24 + nsp], this.epSlicePrune[nep * 24 + nsp]);
      if (depth + 1 + h2 > limit) continue;
      cand[nc++] = [h2, mi, m, ncp, nep, nsp];
    }
    for (let i = 1; i < nc; i++) {
      const t = cand[i];
      let j = i - 1;
      while (j >= 0 && (cand[j][0] > t[0] || (cand[j][0] === t[0] && cand[j][1] > t[1]))) {
        cand[j + 1] = cand[j];
        j--;
      }
      cand[j + 1] = t;
    }
    for (let ci = 0; ci < nc; ci++) {
      const c = cand[ci];
      if (++this.nodes > this.nodeLimit) { this.over = true; return false; }
      this.p2[depth] = c[2];
      if (this.phase2(c[3], c[4], c[5], depth + 1, limit, (c[2] / 3) | 0)) return true;
      if (this.over) return false;
    }
    return false;
  }

  /** Optimal phase-2 for one G1 node: iterative deepening from its lower
   * bound up to maxLimit. The first level that succeeds is optimal for the
   * node, so one G1 node now yields its best possible total. */
  phase2Optimal(cp, ep, sp, maxLimit) {
    const h2 = Math.max(this.cpSlicePrune[cp * 24 + sp], this.epSlicePrune[ep * 24 + sp]);
    for (let L = h2; L <= maxLimit; L++) {
      if (this.phase2(cp, ep, sp, 0, L, -1)) return true;
      if (this.over) return false;
    }
    return false;
  }

  phase1(twist, flip, slice, cp, sl11880, depth, lastFace) {
    if (this.over) return;
    if (depth >= this.bestLen) return;
    const h1 = Math.max(
      this.twistPrune[twist],
      this.flipPrune[flip],
      this.flipSlicePrune[flip * 495 + slice],
      this.twistSlicePrune[twist * 495 + slice],
    );
    if (depth + h1 > this.maxD1) return;
    // Full-solution lower bounds from the pieces: the remaining moves must
    // fix the corners and the slice edges, whatever the phase structure.
    if (depth + this.cpPrune[cp] >= this.bestLen) return;
    if (depth + this.slicePrune[sl11880] >= this.bestLen) return;
    if (depth === this.maxD1) {
      // A G1 node at exactly this phase-1 depth: finish it optimally.
      if (twist === 0 && flip === 0 && slice === 0) {
        const { cp: cp2, ep, sp } = this.phase2Coords(depth);
        const limit2 = this.bestLen - 1 - depth;
        if (limit2 >= 0) {
          this.p1Len = depth;
          this.phase2Optimal(cp2, ep, sp, limit2);
        }
      }
      return;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (face === OPP[lastFace] && face < lastFace) continue;
      if (++this.nodes > this.nodeLimit) { this.over = true; return; }
      const nt = this.twistMove[twist * 18 + m];
      const nf = this.flipMove[flip * 18 + m];
      const ns = this.slicePosMove[slice * 18 + m];
      const ncp = this.cpMove[cp * 18 + m];
      const nsl = this.sliceMove[sl11880 * 18 + m];
      this.p1[depth] = m;
      this.phase1(nt, nf, ns, ncp, nsl, depth + 1, face);
      if (this.over) return;
    }
  }

  /** Two-phase search on one cube; returns move numbers or null. */
  twoPhase(cube, nodeBudget, cap) {
    this.startCube = cube;
    this.best = null;
    this.bestLen = cap;
    this.over = false;
    this.nodeLimit = this.nodes + nodeBudget;
    const twist = twistOf(cube.co);
    const flip = flipOf(cube.eo);
    const slice = slicePosOf(cube.ep);
    // Iterative deepening on the phase-1 depth: at a fixed depth d1 the
    // pruning (depth + h1 <= d1) focuses the search on paths that can still
    // reach G1, instead of wandering the depth-12 tree. Short phase-1
    // depths are tried first; the best total only tightens as we go.
    const h1root = Math.max(
      this.twistPrune[twist],
      this.flipPrune[flip],
      this.flipSlicePrune[flip * 495 + slice],
      this.twistSlicePrune[twist * 495 + slice],
    );
    for (let d1 = h1root; d1 <= 12; d1++) {
      if (d1 >= this.bestLen) break;
      this.maxD1 = d1;
      this.phase1(
        twist, flip, slice,
        lehmerEncode(cube.cp),
        slicePosOf(cube.ep) * 24 + slicePermOf(cube.ep),
        0, -1,
      );
      if (this.over) break;
    }
    return this.best;
  }

  /** Solve one cube with a total node budget across axis/inverse variants. */
  solveOne(cube, budget) {
    let best = null;
    let bestLen = Infinity;
    const shares = [0.4, 0.12, 0.12, 0.12, 0.12, 0.12];
    for (let vi = 0; vi < VARIANTS.length; vi++) {
      const v = VARIANTS[vi];
      let c2 = cube;
      if (v.rot) c2 = Cube.fromFacelets(rotateCubeFacelets(c2.toFacelets(), v.rot));
      if (v.inv) c2 = invertCube(c2);
      const cap = Math.min(23, bestLen);
      const sol = this.twoPhase(c2, Math.floor(budget * shares[vi]), cap);
      if (sol) {
        let mapped = sol;
        if (v.inv) mapped = invertMoves(mapped);
        if (v.rot) {
          mapped = mapped.map((m) => {
            const face = (m / 3) | 0, pow = m % 3;
            return faceFromNormal(applyMat(v.rotInv, FACE_NORMALS[face])) * 3 + pow;
          });
        }
        const merged = mergeMoves(mapped);
        if (merged.length < bestLen) {
          best = merged; bestLen = merged.length;
          if (this.debug) console.error(`  variant ${v.name}: -> ${bestLen} (nodes ${this.nodes})`);
        }
      }
      if (bestLen <= 16) break;
    }
    return best;
  }
}
