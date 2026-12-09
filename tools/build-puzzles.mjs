import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { analyzePuzzle } from './puzzle-proof.mjs';

const require = createRequire(import.meta.url);
const Rules = require('../js/rules.js');
const RNG = require('../js/rng.js');
const bandSizes = [160, 140, 100, 60, 40];
const candidateCounts = bandSizes.map((size) => size * 2);
const starters = [
  [0, 5, 1, 5, 2, 6],
  [2, 0, 4, 6],
  [4, 1, 4, 3, 2, 1, 6, 6, 1, 5, 3, 6],
  [6, 4, 5, 0, 6, 2, 5, 6, 5, 4, 2, 0, 3, 5, 1, 1, 3, 0],
  [1, 1, 3, 3, 5, 5, 3, 5, 1, 2, 2, 1],
];
const bands = bandSizes.map(() => new Map());

function canonical(state) {
  const columns = state.heights.map((_, col) => state.grid.slice(col * 6, (col + 1) * 6).join(''));
  const forward = columns.join('');
  const reflected = columns.reverse().join('');
  return forward < reflected ? forward : reflected;
}

function finishPattern(preset, plan) {
  const state = Rules.createGame({ preset });
  while (!state.terminal) {
    const { col, reply, next } = plan[0];
    Rules.applyCommand(state, { type: 'drop', col });
    if (reply === null) break;
    Rules.applyCommand(state, { type: 'drop', col: reply });
    plan = next;
  }
  const [a, b] = state.terminal.line;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (dx === 0) return 'vertical';
  if (dy === 0) return 'horizontal';
  return dx * dy > 0 ? 'rising' : 'falling';
}

function consider(state, starter = false) {
  if (state.terminal || state.current !== 1) return;
  const proof = analyzePuzzle(state.drops);
  if (!proof || proof.plan.length !== 1) return;
  const band = bands[proof.drops - 1];
  if (band.size >= candidateCounts[proof.drops - 1]) return;
  const key = canonical(state);
  if (band.has(key)) return;
  band.set(key, {
    preset: state.drops.slice(),
    drops: proof.drops,
    plan: proof.plan,
    pattern: finishPattern(state.drops, proof.plan),
    starter,
  });
}

for (const preset of starters) consider(Rules.createGame({ preset }), true);
const rng = RNG.create(0x466f7572);
for (let attempt = 0; attempt < 40000 && bands.some((band, i) => band.size < candidateCounts[i]); attempt++) {
  const state = Rules.createGame({});
  const length = 4 + rng.int(13) * 2;
  for (let index = 0; index < length && !state.terminal; index++) {
    const moves = Rules.legalActions(state);
    Rules.applyCommand(state, moves[rng.int(moves.length)]);
  }
  consider(state);
}

const deck = [];
for (const [bandIndex, collected] of bands.entries()) {
  const required = bandSizes[bandIndex];
  const candidates = [...collected.values()];
  if (candidates.length < required) throw new Error(`Only ${candidates.length} puzzles in depth ${bandIndex + 1}`);
  const selected = candidates.filter((candidate) => candidate.starter);
  const picked = new Set(selected);
  // Rotate over all four types of line. Within a type, balance the first
  // correct column and avoid pouring similar right/left stacks back to back.
  const lineCounts = new Map();
  const columnCounts = new Map();
  function accept(candidate) {
    picked.add(candidate);
    selected.push(candidate);
    lineCounts.set(candidate.pattern, (lineCounts.get(candidate.pattern) || 0) + 1);
    const col = candidate.plan[0].col;
    columnCounts.set(col, (columnCounts.get(col) || 0) + 1);
  }
  selected.splice(0).forEach(accept);
  while (selected.length < required) {
    const score = (candidate) => {
      const repeated = selected.at(-1)?.pattern === candidate.pattern ? 2 : 0;
      return (lineCounts.get(candidate.pattern) || 0) * 4 + (columnCounts.get(candidate.plan[0].col) || 0) + repeated;
    };
    let best = null;
    for (const candidate of candidates) {
      if (picked.has(candidate)) continue;
      if (!best || score(candidate) < score(best)) best = candidate;
    }
    accept(best);
  }
  for (const { drops, preset, plan, pattern } of selected) {
    deck.push({ id: String(deck.length + 1), drops, preset, plan, pattern });
  }
  console.log(`Win in ${bandIndex + 1}: ${required} across ${lineCounts.size} line shapes`);
}
const output = [
  '[\n',
  deck.map((puzzle) => '  ' + JSON.stringify(puzzle)).join(',\n'),
  '\n]\n',
].join('');
writeFileSync(new URL('../assets/puzzles.json', import.meta.url), output);
