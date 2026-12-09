import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { analyzePuzzle } from '../tools/puzzle-proof.mjs';

const require = createRequire(import.meta.url);
const Rules = require('../js/rules.js');
const Store = require('../js/store.js');
const deck = JSON.parse(readFileSync(new URL('../assets/puzzles.json', import.meta.url), 'utf8'));

function positionKey(preset) {
  const state = Rules.createGame({ preset });
  const columns = state.heights.map((_, col) => state.grid.slice(col * state.rows, (col + 1) * state.rows).join(''));
  const forward = columns.join('');
  const reflected = columns.reverse().join('');
  return forward < reflected ? forward : reflected;
}

function exercisePlan(state, plan, remaining) {
  assert.ok(remaining > 0);
  assert.ok(plan.length > 0);
  for (const step of plan) {
    const branch = Rules.deserialize(Rules.serialize(state));
    assert.ok(Rules.applyCommand(branch, { type: 'drop', col: step.col }).ok);
    if (step.reply === null) {
      assert.equal(branch.terminal?.winner, 1);
    } else {
      assert.equal(branch.current, 2);
      assert.ok(Rules.applyCommand(branch, { type: 'drop', col: step.reply }).ok);
      assert.equal(branch.current, 1);
      exercisePlan(branch, step.next, remaining - 1);
    }
  }
}

test('the fixed puzzle deck has 500 unique positions, an increasing budget, and legal defenses in the shipped rules', () => {
  assert.equal(deck.length, 500);
  assert.equal(new Set(deck.map(({ preset }) => positionKey(preset))).size, 500);
  const depths = new Map();
  let previous = 1;
  for (const [i, puzzle] of deck.entries()) {
    assert.equal(puzzle.id, String(i + 1));
    assert.ok(puzzle.drops >= previous);
    previous = puzzle.drops;
    depths.set(puzzle.drops, (depths.get(puzzle.drops) || 0) + 1);
    const proof = analyzePuzzle(puzzle.preset);
    assert.equal(proof.drops, puzzle.drops);
    assert.deepEqual(proof.plan, puzzle.plan);
    assert.equal(puzzle.plan.length, 1);
    exercisePlan(Rules.createGame({ preset: puzzle.preset, moveLimit: puzzle.drops }), puzzle.plan, puzzle.drops);
  }
  assert.deepEqual([...depths.values()], [160, 140, 100, 60, 40]);
});

test('solved puzzles survive old-save loading and merge with cloud progress by puzzle ID', () => {
  const old = Store.normalize({ v: 1, lessons: { 'first-drop': true } });
  assert.deepEqual(old.puzzles, {});
  old.puzzles['1'] = true;
  const remote = Store.defaults();
  remote.puzzles['301'] = true;
  assert.deepEqual(Store.mergeStores(remote, old).puzzles, { '1': true, '301': true });
});
