// LudoNova game rules. Shared by the server (online) and the browser (offline vs computer).
(function (root) {
  const LAST = 56, TRACK = 52;
  const STARTS = { red: 0, green: 13, yellow: 26, blue: 39 };
  const COLORS = { 2: ['blue', 'green'], 3: ['blue', 'red', 'green'], 4: ['blue', 'red', 'green', 'yellow'] };
  const SAFE = [0, 8, 13, 21, 26, 34, 39, 47];
  const MODES = {
    classic: { label: 'Classic Ludo', startOpen: 2, turnSec: 90, maxSkips: 1, maxTurns: 0, durationMs: 0 },
    five: { label: '5 Minute', startOpen: 4, turnSec: 15, maxSkips: 3, maxTurns: 0, durationMs: 5 * 60000 },
    turns25: { label: '25 Turns', startOpen: 4, turnSec: 15, maxSkips: 3, maxTurns: 25, durationMs: 0 }
  };

  function rulesFor(mode, custom) {
    const r = Object.assign({ safeCells: true, tripleSix: true }, MODES[mode] || MODES.classic);
    const c = custom || {};
    if ([0, 2, 4].includes(c.startOpen)) r.startOpen = c.startOpen;
    if ([15, 30, 60, 90].includes(c.turnSec)) r.turnSec = c.turnSec;
    if (typeof c.safeCells === 'boolean') r.safeCells = c.safeCells;
    if (typeof c.tripleSix === 'boolean') r.tripleSix = c.tripleSix;
    return r;
  }

  // players: [{id,name,...}] in turn order
  function create(mode, players, custom, now) {
    const rules = rulesFor(mode, custom);
    const colors = COLORS[players.length];
    if (!colors) throw new Error('A match needs 2 to 4 players');
    const g = {
      mode, rules, startedAt: now, turn: 0, pending: null, lastRoll: null, lastMove: null,
      over: false, ranking: null, deadline: now + 3000 + rules.turnSec * 1000,
      players: players.map((p, i) => Object.assign({}, p, {
        color: colors[i], out: false, skips: 0, sixes: 0, turns: 0, captures: 0,
        tokens: [0, 1, 2, 3].map(n => (n < rules.startOpen ? 0 : -1))
      }))
    };
    return g;
  }

  const homeCount = p => p.tokens.filter(t => t === LAST).length;
  const score = p => p.tokens.reduce((a, t) => a + Math.max(0, t), 0) + homeCount(p) * LAST;
  const cellOf = (p, rel) => (rel >= 0 && rel <= 50 ? (STARTS[p.color] + rel) % TRACK : null);
  const movable = (p, dice) => p.tokens
    .map((t, i) => (t === -1 ? (dice === 6 ? i : -1) : (t + dice <= LAST ? i : -1)))
    .filter(i => i >= 0);

  function canPlay(g, p) { return !p.out && !(g.rules.maxTurns && p.turns >= g.rules.maxTurns); }

  function finish(g) {
    g.over = true;
    g.pending = null;
    g.ranking = g.players.slice().sort((a, b) =>
      (a.out - b.out) || (homeCount(b) === 4) - (homeCount(a) === 4) || score(b) - score(a)
    ).map(p => p.id);
    const [a, b] = g.ranking.map(id => g.players.find(p => p.id === id));
    g.draw = !a.out && !b.out && homeCount(a) < 4 && score(a) === score(b);
  }

  function checkOver(g, now) {
    if (g.over) return true;
    const alive = g.players.filter(p => !p.out);
    if (alive.length < 2 ||
        g.players.some(p => homeCount(p) === 4) ||
        (g.rules.durationMs && now - g.startedAt >= g.rules.durationMs) ||
        !g.players.some(p => canPlay(g, p))) finish(g);
    return g.over;
  }

  function next(g, extra, now) {
    const p = g.players[g.turn];
    g.pending = null;
    if (!extra) { p.turns++; p.sixes = 0; }
    if (checkOver(g, now)) return;
    if (!extra || !canPlay(g, p)) {
      for (let k = 1; k <= g.players.length; k++) {
        const i = (g.turn + k) % g.players.length;
        if (canPlay(g, g.players[i])) { g.turn = i; break; }
      }
    }
    g.deadline = now + g.rules.turnSec * 1000;
  }

  function move(g, playerId, index, now) {
    const p = g.players[g.turn];
    if (g.over || p.id !== playerId || !g.pending || !g.pending.movable.includes(index)) return false;
    const dice = g.pending.dice;
    const from = p.tokens[index];
    const to = from === -1 ? 0 : from + dice;
    p.tokens[index] = to;
    let captured = false;
    const cell = cellOf(p, to);
    if (cell !== null && !(g.rules.safeCells && SAFE.includes(cell))) {
      const hits = [];
      g.players.forEach(o => {
        if (o !== p && !o.out) o.tokens.forEach((t, i) => { if (cellOf(o, t) === cell) hits.push([o, i]); });
      });
      if (hits.length === 1) { hits[0][0].tokens[hits[0][1]] = 0; captured = true; p.captures++; }
    }
    g.lastMove = { playerId, index, from, to, captured, home: to === LAST, at: now };
    next(g, dice === 6 || captured || to === LAST, now);
    return true;
  }

  function roll(g, playerId, dice, now) {
    if (checkOver(g, now)) return false;
    const p = g.players[g.turn];
    if (p.id !== playerId || g.pending) return false;
    g.lastRoll = { playerId, dice, at: now };
    p.sixes = dice === 6 ? p.sixes + 1 : 0;
    if (g.rules.tripleSix && p.sixes >= 3) { next(g, false, now); return true; }
    const m = movable(p, dice);
    if (!m.length) { next(g, dice === 6, now); return true; }
    g.pending = { dice, movable: m };
    if (m.every(i => p.tokens[i] === p.tokens[m[0]])) move(g, playerId, m[0], now);
    else g.deadline = now + g.rules.turnSec * 1000;
    return true;
  }

  // Simple computer player: prefer home, then captures, then opening, then the leading token.
  function bestMove(g) {
    const p = g.players[g.turn], dice = g.pending.dice;
    let best = g.pending.movable[0], bestScore = -1e9;
    for (const i of g.pending.movable) {
      const from = p.tokens[i], to = from === -1 ? 0 : from + dice, cell = cellOf(p, to);
      let s = to;
      if (to === LAST) s += 500;
      if (from === -1) s += 80;
      if (cell !== null) {
        const safe = g.rules.safeCells && SAFE.includes(cell);
        if (safe) s += 30;
        g.players.forEach(o => {
          if (o === p || o.out) return;
          o.tokens.forEach(t => {
            const oc = cellOf(o, t);
            if (oc === null) return;
            if (oc === cell && !safe) s += 200;
            const gap = (cell - oc + TRACK) % TRACK;
            if (!safe && gap >= 1 && gap <= 6) s -= 40;
          });
        });
      }
      if (s > bestScore) { bestScore = s; best = i; }
    }
    return best;
  }

  function leave(g, playerId, now) {
    const i = g.players.findIndex(p => p.id === playerId);
    if (i < 0 || g.over || g.players[i].out) return false;
    g.players[i].out = true;
    if (checkOver(g, now)) return true;
    if (g.turn === i) next(g, false, now);
    return true;
  }

  // Called every second by the server. Returns true if the game changed.
  function tick(g, now) {
    if (g.over) return false;
    if (checkOver(g, now)) return true;
    if (now < g.deadline) return false;
    const p = g.players[g.turn];
    if (g.pending) return move(g, p.id, bestMove(g), now);
    if (++p.skips >= g.rules.maxSkips) return leave(g, p.id, now);
    next(g, false, now);
    return true;
  }

  const api = { LAST, STARTS, SAFE, MODES, rulesFor, create, roll, move, leave, tick, bestMove, score, homeCount };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(this);
