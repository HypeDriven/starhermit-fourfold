import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Rules = require('../js/rules.js');
const WIDTH = 7;
const HEIGHT = 6;
const STRIDE = BigInt(HEIGHT + 1);
const SIZE = BigInt(WIDTH) * STRIDE;
const ORDER = [3, 2, 4, 1, 5, 0, 6];
const BOTTOM = ORDER.reduce((mask, col) => mask | 1n << (BigInt(col) * STRIDE), 0n);
const BOARD = BOTTOM * ((1n << BigInt(HEIGHT)) - 1n);
const COLUMNS = Array.from({ length: WIDTH }, (_, col) => ((1n << BigInt(HEIGHT)) - 1n) << (BigInt(col) * STRIDE));

function isFour(bits) {
  for (const shift of [1n, STRIDE - 1n, STRIDE, STRIDE + 1n]) {
    const pair = bits & (bits >> shift);
    if ((pair & (pair >> (2n * shift))) !== 0n) return true;
  }
  return false;
}

function options(left, right) {
  return ((left | right) + BOTTOM) & BOARD;
}

function attackBits(left, moves) {
  let wins = 0n;
  while (moves) {
    const move = moves & -moves;
    if (isFour(left | move)) wins |= move;
    moves ^= move;
  }
  return wins;
}

function fromPreset(preset) {
  const state = Rules.createGame({ board: { cols: WIDTH, rows: HEIGHT }, preset });
  if (state.current !== 1 || state.terminal) throw new Error('Puzzle must open on a live player-one turn');
  let one = 0n;
  let two = 0n;
  for (let col = 0; col < WIDTH; col++) {
    for (let row = 0; row < HEIGHT; row++) {
      const player = Rules.cellAt(state, col, row);
      const bit = 1n << (BigInt(col) * STRIDE + BigInt(row));
      if (player === 1) one |= bit;
      if (player === 2) two |= bit;
    }
  }
  return { one, two };
}

/** Check every legal defense. The budget counts only the solver's drops. */
export function analyzePuzzle(preset, maxDrops = 5) {
  if (!Number.isInteger(maxDrops) || maxDrops < 1 || maxDrops > 5) throw new Error('Invalid puzzle depth');
  const { one, two } = fromPreset(preset);
  const memo = new Map();
  function canForce(x, o, turn, remaining) {
    const key = (x | (o << SIZE)) * 16n + BigInt(remaining * 2 + turn);
    if (memo.has(key)) return memo.get(key);
    const result = search(x, o, turn, remaining);
    memo.set(key, result);
    return result;
  }
  function search(x, o, turn, remaining) {
    if (remaining < 1) return false;
    const moves = options(x, o);
    if (!moves) return false;
    const mine = turn === 0 ? x : o;
    const rival = turn === 0 ? o : x;
    if (attackBits(mine, moves)) return turn === 0;
    if (turn === 0 && remaining === 1) return false;
    const threat = attackBits(rival, moves);
    if (threat && (threat & (threat - 1n))) return turn === 1;
    const choices = threat || moves;
    for (const col of ORDER) {
      const move = choices & COLUMNS[col];
      if (!move) continue;
      if (turn === 0 && canForce(x | move, o, 1, remaining - 1)) return true;
      if (turn === 1 && !canForce(x, o | move, 0, remaining)) return false;
    }
    return turn === 1;
  }

  let drops = 1;
  while (drops <= maxDrops && !canForce(one, two, 0, drops)) drops++;
  if (drops > maxDrops) return null;

  // For each still-winning player move, choose the defense that consumes
  // the most remaining turns. Store that compact line of play for the game.
  function makePlan(x, o, remaining) {
    const moves = options(x, o);
    const plan = [];
    for (const col of ORDER) {
      const move = moves & COLUMNS[col];
      if (!move) continue;
      const after = x | move;
      if (isFour(after)) {
        plan.push({ col, reply: null });
        continue;
      }
      if (!canForce(after, o, 1, remaining - 1)) continue;
      let best = null;
      const threats = attackBits(after, options(after, o));
      for (const reply of ORDER) {
        const defense = options(after, o) & COLUMNS[reply];
        if (!defense) continue;
        let cost = 1;
        while (cost < remaining - 1 && !canForce(after, o | defense, 0, cost)) cost++;
        const blocks = (threats & defense) !== 0n;
        if (!best || best.cost < cost || (best.cost === cost && blocks && !best.blocks)) {
          best = { reply, defense, cost, blocks };
        }
      }
      if (!best) throw new Error('Proof has no playable defense');
      const next = makePlan(after, o | best.defense, remaining - 1);
      plan.push({ col, reply: best.reply, next });
    }
    return plan;
  }
  return { drops, plan: makePlan(one, two, drops) };
}
