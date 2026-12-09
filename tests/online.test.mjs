import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildServer } from '../tools/build-server.mjs';

const source = readFileSync(new URL('../score-script.js', import.meta.url), 'utf8');
function localHost(playerStates = {}) {
  const env = {};
  runInNewContext(source, env);
  const game = env.game;
  const players = [{ id: 'a', name: 'Ada' }, { id: 'b', name: 'Bram' }];
  let state;
  const invoke = (fn, details = {}) => {
    const result = JSON.parse(JSON.stringify(game[fn]({
      now: 100, random: 0.1, players, playerStates, sessionState: state, ...details,
    })));
    if (result.ok && result.sessionState) state = result.sessionState;
    if (result.ok && result.playerStates) playerStates = result.playerStates;
    return result;
  };
  return {
    start: (details) => invoke('createSession', details),
    move: (from, data) => invoke('onPlayerMessage', { message: { from, data } }),
    tick: (now) => invoke('onTick', { now }),
  };
}

test('the standalone platform authority packages the current shared rules', () => {
  assert.equal(source, buildServer());
});

test('classic online games accept only authenticated live turns and update both public records', () => {
  const host = localHost({ a: { elo: 1200, wins: 2 }, b: { elo: 1200, losses: 1 } });
  assert.equal(host.start({ matchmaking: { queue: 'classic' } }).sessionState.board.cols, 7);
  assert.deepEqual(host.move('a', { type: 'sync' }).broadcast[0].to, ['a']);
  assert.equal(host.move('outsider', { type: 'sync' }).ok, false);
  assert.equal(host.move('b', { type: 'drop', turn: 0, col: 0 }).ok, false);
  assert.equal(host.move('a', { type: 'result', scores: { 'online-wins': 500 } }).ok, false);
  let final;
  for (const [turn, col] of [3, 0, 3, 0, 3, 0, 3].entries()) {
    const player = turn % 2 === 0 ? 'a' : 'b';
    final = host.move(player, { type: 'drop', turn, col, player: 99 });
    assert.equal(final.ok, true);
    assert.equal(final.sessionState.board.turn, turn + 1);
    assert.equal(host.move(player, { type: 'drop', turn, col }).ok, false);
  }
  assert.deepEqual(final.result, { kind: 'player-1', reason: 'line-four' });
  assert.deepEqual(final.eloUpdates, { a: 1216, b: 1184 });
  assert.deepEqual(final.scores, { 'online-games': { a: 3, b: 2 }, 'online-wins': { a: 3, b: 0 } });
  assert.equal(final.broadcast[0].data.players[0].wins, 3);
});

test('solo reports cannot claim public online wins or games', () => {
  const host = localHost();
  assert.equal(host.start({ players: [{ id: 'a' }, { id: 'ai', ai: true }] }).sessionState.kind, 'solo');
  const result = host.move('a', { type: 'result', scores: { 'high-score': 500, 'online-games': 500, 'online-wins': 500 } });
  assert.deepEqual(result.scores, { 'high-score': { a: 500 } });
});

test('private invites use the same authority and enforce their own turn deadline', () => {
  const host = localHost();
  const { sessionState } = host.start();
  assert.equal(host.tick(sessionState.deadline - 1).result, undefined);
  assert.deepEqual(host.tick(sessionState.deadline).result, { kind: 'player-2', reason: 'time-up' });
  assert.equal(host.tick(sessionState.deadline + 1).result, undefined);
});
