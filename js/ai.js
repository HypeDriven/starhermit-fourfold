/* Fourfold — deterministic practice AI.
 * All difficulty levels consume the same legal-action API as the player;
 * search randomness comes from a seeded stream derived per position, so
 * the same (state, seed, level) always yields the same column.
 * UMD: browser (window.FFAI) and Node.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FFAI = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LEVELS = [
    { id: 1, name: 'Casual',  depth: 0 },
    { id: 2, name: 'Steady',  depth: 1 },
    { id: 5, name: 'Level 3', depth: 2 },
    { id: 6, name: 'Level 4', depth: 3 },
    { id: 7, name: 'Level 5', depth: 4 },
    { id: 8, name: 'Level 6', depth: 5 },
    { id: 3, name: 'Sharp',   depth: 6 },
    { id: 9, name: 'Level 8', depth: 7 },
    { id: 4, name: 'Master',  depth: 8 },
    { id: 10, name: 'Grandmaster', depth: 9 }
  ];
  var DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  var WINDOWS = new Map();
  function windowsOf(cols, rows, connect) {
    var key = cols + ':' + rows + ':' + connect;
    if (WINDOWS.has(key)) return WINDOWS.get(key);
    var cells = [];
    for (var col = 0; col < cols; col++) {
      for (var row = 0; row < rows; row++) {
        for (var d = 0; d < DIRS.length; d++) {
          var dc = DIRS[d][0], dr = DIRS[d][1];
          var endCol = col + dc * (connect - 1), endRow = row + dr * (connect - 1);
          if (endCol < 0 || endCol >= cols || endRow < 0 || endRow >= rows) continue;
          for (var step = 0; step < connect; step++) {
            cells.push((col + dc * step) * rows + row + dr * step);
          }
        }
      }
    }
    var through = Array.from({ length: cols * rows }, function () { return []; });
    for (var index = 0; index < cells.length; index++) {
      through[cells[index]].push(Math.floor(index / connect));
    }
    var geometry = { cells: Int16Array.from(cells), through: through };
    WINDOWS.set(key, geometry);
    return geometry;
  }

  // ---------- lightweight mutable board (apply/undo, no allocation) ----------

  function fromState(state) {
    var center = (state.cols - 1) / 2;
    var ordered = Array.from({ length: state.cols }, function (_, i) { return i; });
    ordered = ordered.filter(function (col) { return state.cfg.bannedCols.indexOf(col) === -1; });
    ordered.sort(function (a, b) { return Math.abs(a - center) - Math.abs(b - center) || a - b; });
    var windows = windowsOf(state.cols, state.rows, state.connect);
    var emptyScore = windowScore(0, 0, state.connect) * (windows.cells.length / state.connect);
    var b = {
      cols: state.cols,
      rows: state.rows,
      connect: state.connect,
      grid: Int8Array.from(state.grid),
      heights: Int8Array.from(state.heights),
      banned: state.cfg.bannedCols,
      through: windows.through,
      ordered: ordered,
      codes: new Uint16Array(state.cols),
      counts1: new Uint8Array(windows.cells.length / state.connect),
      counts2: new Uint8Array(windows.cells.length / state.connect),
      weights: Array.from({ length: state.cols }, function (_, col) { return 3 - Math.min(3, Math.abs(col - center)); }),
      score1: emptyScore,
      score2: emptyScore
    };
    for (var col = 0; col < state.cols; col++) {
      var code = 1;
      for (var row = 0; row < b.heights[col]; row++) {
        var cell = col * b.rows + row;
        var player = b.grid[cell];
        code = (code << 1) + player - 1;
        adjustScore(b, col, cell, player, 1);
      }
      b.codes[col] = code;
    }
    return b;
  }

  function legalCols(b) {
    var out = [];
    for (var c = 0; c < b.cols; c++)
      if (b.heights[c] < b.rows && b.banned.indexOf(c) === -1) out.push(c);
    return out;
  }

  function drop(b, col, player) {
    var cell = col * b.rows + b.heights[col];
    adjustScore(b, col, cell, player, 1);
    b.codes[col] = (b.codes[col] << 1) + player - 1;
    b.grid[cell] = player;
    b.heights[col]++;
  }
  function undrop(b, col) {
    b.heights[col]--;
    var cell = col * b.rows + b.heights[col];
    adjustScore(b, col, cell, b.grid[cell], -1);
    b.codes[col] >>>= 1;
    b.grid[cell] = 0;
  }

  function winsAt(b, col, player) {
    var row = b.heights[col];
    if (row >= b.rows) return false;
    for (var d = 0; d < 4; d++) {
      var n = 1;
      for (var s = -1; s <= 1; s += 2) {
        var dc = DIRS[d][0] * s, dr = DIRS[d][1] * s;
        var c = col + dc, r = row + dr;
        while (c >= 0 && c < b.cols && r >= 0 && r < b.rows &&
               b.grid[c * b.rows + r] === player) { n++; c += dc; r += dr; }
      }
      if (n >= b.connect) return true;
    }
    return false;
  }

  // Immediate winning columns for a player.
  function winningCols(b, player) {
    var out = [];
    var cols = legalCols(b);
    for (var i = 0; i < cols.length; i++)
      if (winsAt(b, cols[i], player)) out.push(cols[i]);
    return out;
  }

  // ---------- heuristic evaluation (2-player) ----------

  function windowScore(mine, theirs, k) {
    if (mine && theirs) return 0;
    if (!theirs) {
      if (mine === k - 1) return 80;
      if (mine === k - 2) return 12;
      if (mine === k - 3) return 3;
    }
    if (!mine) {
      if (theirs === k - 1) return -90;
      if (theirs === k - 2) return -14;
    }
    return 0;
  }

  // Only windows crossing the new disc change. Maintain both perspectives
  // since defensive and attacking patterns have different weights.
  function adjustScore(b, col, cell, player, delta) {
    var cells = b.through[cell], k = b.connect;
    var count = player === 1 ? b.counts1 : b.counts2;
    var weight = b.weights[col] * delta * (player === 1 ? 1 : -1);
    b.score1 += weight;
    b.score2 -= weight;
    for (var i = 0; i < cells.length; i++) {
      var index = cells[i];
      var one = b.counts1[index], two = b.counts2[index];
      count[index] += delta;
      var nextOne = b.counts1[index], nextTwo = b.counts2[index];
      b.score1 += windowScore(nextOne, nextTwo, k) - windowScore(one, two, k);
      b.score2 += windowScore(nextTwo, nextOne, k) - windowScore(two, one, k);
    }
  }

  // Center-out column order makes search deterministic without randomness.
  function orderedCols(b) {
    return b.ordered.filter(function (col) { return b.heights[col] < b.rows; });
  }

  var WIN_SCORE = 1000000;

  function negamax(b, player, depth, alpha, beta, ply, table) {
    var cols = orderedCols(b);
    if (cols.length === 0) return 0; // draw
    if (depth === 0) return player === 1 ? b.score1 : b.score2;
    // Falling discs make a column's bit sequence a complete key. Equal
    // positions reached by different move orders also have equal ply.
    var key, stored;
    if (depth > 1) {
      key = String.fromCharCode.apply(null, b.codes);
      stored = table.get(key);
      if (stored && (stored.bound === 0 || (stored.bound === 1 ? stored.score >= beta : stored.score <= alpha))) return stored.score;
    }
    var initialAlpha = alpha;
    var best = -Infinity;
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      if (winsAt(b, c, player)) return WIN_SCORE - ply; // faster win preferred
      drop(b, c, player);
      var v = -negamax(b, 3 - player, depth - 1, -beta, -alpha, ply + 1, table);
      undrop(b, c);
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    if (key !== undefined) table.set(key, { score: best, bound: best >= beta ? 1 : best <= initialAlpha ? -1 : 0 });
    return best;
  }

  function searchMove(b, player, depth, rng) {
    var cols = orderedCols(b);
    var best = -Infinity, bestCols = [];
    var table = new Map();
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      var v;
      if (winsAt(b, c, player)) v = WIN_SCORE;
      else {
        drop(b, c, player);
        // Scores come in half steps. Allow exact ties through the window
        // so the seed still resolves ties at the root.
        v = -negamax(b, 3 - player, depth - 1, -Infinity, -best + 0.25, 1, table);
        undrop(b, c);
      }
      if (v > best) { best = v; bestCols = [c]; }
      else if (v === best) bestCols.push(c);
    }
    // Seeded tie-break among equally-scored columns.
    return bestCols[rng ? rng.int(bestCols.length) : 0];
  }

  // ---------- level behaviors ----------

  function pickRandom(cols, rng) { return cols[rng.int(cols.length)]; }

  function safeCols(b, player) {
    // Columns that do not hand the opponent an immediate win.
    var opp = 3 - player;
    var out = [];
    var cols = legalCols(b);
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      drop(b, c, player);
      var danger = winningCols(b, opp).length > 0;
      undrop(b, c);
      if (!danger) out.push(c);
    }
    return out.length ? out : cols; // all moves lose: pick any
  }

  // Multi-player (>2): win now, block anyone's immediate win, else safe-ish.
  function multiMove(b, player, players, rng) {
    var wins = winningCols(b, player);
    if (wins.length) return pickRandom(wins, rng);
    for (var p = 1; p <= players; p++) {
      if (p === player) continue;
      var blocks = winningCols(b, p);
      if (blocks.length) return pickRandom(blocks, rng);
    }
    return pickRandom(legalCols(b), rng);
  }

  /**
   * chooseMove(state, level, rng) → column index.
   * state: a rules-engine state whose `current` is the AI player.
   * level: stable difficulty ID. rng: seeded stream (deterministic tie-breaks).
   */
  function chooseMove(state, level, rng) {
    var b = fromState(state);
    var me = state.current;
    var cols = legalCols(b);
    if (!cols.length) return -1;
    if (state.players > 2) return multiMove(b, me, state.players, rng);
    var opp = 3 - me;

    if (level <= 1) {
      // Casual: sometimes misses wins and blocks, prefers random play.
      var w = winningCols(b, me);
      if (w.length && rng.next() < 0.55) return pickRandom(w, rng);
      var bl = winningCols(b, opp);
      if (bl.length && rng.next() < 0.5) return pickRandom(bl, rng);
      return pickRandom(cols, rng);
    }

    if (level === 2) {
      var w2 = winningCols(b, me);
      if (w2.length) return pickRandom(w2, rng);
      var bl2 = winningCols(b, opp);
      if (bl2.length) return pickRandom(bl2, rng);
      return pickRandom(safeCols(b, me), rng);
    }

    var selected = LEVELS.find(function (entry) { return entry.id === level; });
    return searchMove(b, me, selected ? selected.depth : 8, rng);
  }

  /** Hint for the local player: strong search on their behalf. */
  function suggestMove(state, rng) {
    if (state.players > 2) return multiMove(fromState(state), state.current, state.players, rng);
    return searchMove(fromState(state), state.current, 6, rng);
  }

  return { LEVELS: LEVELS, chooseMove: chooseMove, suggestMove: suggestMove };
});
