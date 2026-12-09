// StarHermit server entry. Package it with the shared Fourfold rules.

// BOARDS:BEGIN — JSON, read by tools/leaderboards.mjs to create the boards.
var BOARDS = {
  "high-score": { "name": "High score", "scoreType": "integer", "sortDirection": "desc", "minScore": 0, "maxScore": 10000 },
  "online-games": { "name": "Online games", "scoreType": "integer", "sortDirection": "desc", "minScore": 0, "maxScore": 100000000 },
  "online-wins": { "name": "Online wins", "scoreType": "integer", "sortDirection": "desc", "minScore": 0, "maxScore": 100000000 }
};
// BOARDS:END

function valid(board, v) {
  if (typeof v !== 'number' || !isFinite(v)) return false;
  if (board.scoreType !== 'decimal' && Math.floor(v) !== v) return false;
  if (board.scoreType === 'time-ms' && v < 0) return false;
  if (board.minScore != null && v < board.minScore) return false;
  if (board.maxScore != null && v > board.maxScore) return false;
  return true;
}

var RULES = globalThis.FFRules;
var TURN_MS = 60000;

function standings(ctx, id) {
  var saved = (ctx.playerStates || {})[id] || {};
  return Object.assign({}, saved, {
    elo: Number.isFinite(saved.elo) ? saved.elo : 1200,
    wins: saved.wins || 0, losses: saved.losses || 0, draws: saved.draws || 0,
  });
}

function viewOf(ctx, state, playerStates) {
  return {
    type: 'fourfold',
    board: state.board,
    deadline: state.deadline,
    players: state.players.map(function (entry) {
      var record = playerStates ? playerStates[entry.id] : standings(ctx, entry.id);
      return {
        id: entry.id, name: entry.name, elo: record.elo,
        wins: record.wins, losses: record.losses, draws: record.draws,
      };
    }),
  };
}

function snapshot(ctx, state, to) {
  return { ok: true, sessionState: state, broadcast: [{ to: to || 'all', data: viewOf(ctx, state) }] };
}

function updateSummary(state) {
  state.summary = {
    status: state.board.terminal ? 'finished' : 'active',
    turnPlayerId: state.board.terminal ? null : state.players[state.board.current - 1].id,
    deadline: state.board.terminal ? null : state.deadline,
    moveCount: state.board.turn,
  };
}

function finalize(ctx, state) {
  var winner = state.board.terminal.winner;
  updateSummary(state);
  var ids = state.players.map(function (entry) { return entry.id; });
  var records = ids.map(function (id) { return standings(ctx, id); });
  var expected = 1 / (1 + Math.pow(10, (records[1].elo - records[0].elo) / 400));
  var outcome = winner === 0 ? 0.5 : winner === 1 ? 1 : 0;
  var delta = Math.round(32 * (outcome - expected));
  var playerStates = {}, eloUpdates = {};
  var scores = { 'online-games': {}, 'online-wins': {} };
  for (var i = 0; i < ids.length; i++) {
    var record = records[i];
    record.elo = Math.max(0, record.elo + (i === 0 ? delta : -delta));
    record[winner === 0 ? 'draws' : winner === i + 1 ? 'wins' : 'losses']++;
    playerStates[ids[i]] = record;
    eloUpdates[ids[i]] = record.elo;
    scores['online-games'][ids[i]] = record.wins + record.losses + record.draws;
    scores['online-wins'][ids[i]] = record.wins;
  }
  return {
    ok: true, sessionState: state, playerStates: playerStates, eloUpdates: eloUpdates, scores: scores,
    broadcast: [{ to: 'all', data: viewOf(ctx, state, playerStates) }],
    result: { kind: winner === 0 ? 'draw' : 'player-' + winner, reason: state.board.terminal.reason },
  };
}

function expire(ctx, state) {
  if (state && state.kind === 'duel' && !state.board.terminal && ctx.now >= state.deadline) {
    RULES.applyCommand(state.board, { type: 'timeout', player: state.board.current });
    return finalize(ctx, state);
  }
  return null;
}

function startDuel(ctx, humans) {
  var first = ctx.random < 0.5 ? 0 : 1;
  var players = [humans[first], humans[1 - first]].map(function (p) {
    return { id: p.id, name: p.name || '' };
  });
  var board = RULES.createGame({
    kind: 'online', seed: (ctx.random * 4294967296) >>> 0, board: { cols: 7, rows: 6 },
    connect: 4, players: 2, timeLimitSec: TURN_MS / 1000,
  });
  var state = { kind: 'duel', players: players, board: board, deadline: ctx.now + TURN_MS };
  updateSummary(state);
  return { ok: true, sessionState: state };
}

function duelCommand(ctx, state, data) {
  var from = ctx.message.from;
  var seat = state.players.findIndex(function (p) { return p.id === from; }) + 1;
  if (!seat || state.board.terminal) return { ok: false, error: 'Match unavailable' };
  var expired = expire(ctx, state);
  if (expired) return expired;
  if (data.type === 'sync') return snapshot(ctx, state, [from]);
  var cmd;
  if (data.type === 'resign') cmd = { type: 'resign', player: seat };
  else if (data.type === 'drop' && data.turn === state.board.turn) cmd = { type: 'drop', player: seat, col: data.col };
  else return { ok: false, error: 'Unknown or stale command' };
  var result = RULES.applyCommand(state.board, cmd);
  if (!result.ok) return { ok: false, error: result.reason };
  if (state.board.terminal) return finalize(ctx, state);
  state.deadline = ctx.now + TURN_MS;
  updateSummary(state);
  return snapshot(ctx, state);
}

globalThis.game = {
  tickRateHz: 0.5,
  queues: [{ key: 'classic', teams: 2, teamSize: 1 }],

  createSession: function (ctx) {
    var humans = ctx.players.filter(function (p) { return !p.ai; });
    if (humans.length === 2) return startDuel(ctx, humans);
    if (humans.length !== 1 || ctx.matchmaking) return { ok: false, error: 'Two players required' };
    return { ok: true, sessionState: { kind: 'solo', startedAt: ctx.now, summary: { status: 'active' } } };
  },

  onPlayerMessage: function (ctx) {
    var data = ctx.message.data || {};
    if (ctx.sessionState && ctx.sessionState.kind === 'duel') return duelCommand(ctx, ctx.sessionState, data);
    if (data.type !== 'result' || !data.scores || typeof data.scores !== 'object') {
      return { ok: false, error: 'Unknown command' };
    }
    var from = ctx.message.from;
    var scores = {}, accepted = [];
    var high = data.scores['high-score'];
    if (valid(BOARDS['high-score'], high)) {
      scores['high-score'] = {};
      scores['high-score'][from] = high;
      accepted.push('high-score');
    }
    var state = ctx.sessionState || {};
    state.summary = { status: 'finished' };
    return {
      ok: true,
      sessionState: state,
      scores: scores,
      broadcast: [{ to: [from], data: { type: 'result-ack', accepted: accepted } }],
      result: { kind: 'finished', reason: 'result' }
    };
  },

  onTick: function (ctx) { return expire(ctx, ctx.sessionState) || { ok: true }; }
};
