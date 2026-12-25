const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
};
let token = store.get('ln_token'), user = null, settings = {}, page = 'home', events = null;
let match = null, offline = null, offset = 0, seenRoll = 0, seenMove = 0, finished = new Set(), poll = null;
let muted = store.get('ln_muted') === '1';

async function api(url, body) {
  const r = await fetch('/api/' + url, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-user-token': token || '' },
    body: body && JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && token) logout(); throw new Error(d.error || 'Network error'); }
  return d;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2600); }
const run = fn => Promise.resolve().then(fn).catch(e => toast(e.message));
function modal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; }
const closeModal = () => { $('#modal').hidden = true; };

// ---------- sound ----------
let ac;
function tone(freq, wave = 'sine', delay = 0, dur = 0.09) {
  if (muted) return;
  try {
    ac = ac || new AudioContext(); ac.resume();
    const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
    o.type = wave; o.frequency.value = freq; g.gain.setValueAtTime(0.09, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur);
  } catch {}
}
const diceSound = s => [1, 1.5, 1.25, 2].forEach((m, i) => tone(s.note * m, s.wave, i * 0.06));
const winSound = () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 'triangle', i * 0.12, 0.2));

// ---------- ads (placeholder until an ad network is connected) ----------
const Ads = {
  // category: profile and theme have separate 3 hour cooldowns; match, purchase and wallet show each time.
  show(category, done) {
    const key = 'ln_ad_' + category, cool = ['profile', 'theme'].includes(category) ? 3 * 3600e3 : 0;
    if (!settings.adsEnabled || (cool && Date.now() - Number(store.get(key) || 0) < cool)) return done?.();
    store.set(key, String(Date.now()));
    let n = 5;
    modal(`<h3>Test advertisement</h3><p class="muted">A real ad network goes here.</p><p id="adN">${n}</p>`);
    const iv = setInterval(() => {
      if (--n > 0) { const el = $('#adN'); if (el) el.textContent = n; return; }
      clearInterval(iv); closeModal(); done?.();
    }, 1000);
  }
};

// ---------- common pieces ----------
const AVATARS = { a1: '🦁', a2: '🐼', a3: '🦊', a4: '🦉', a5: '🐲' };
const avatar = (a, cls = '') => AVATARS[a] || !a
  ? `<span class="avatar ${cls}">${AVATARS[a] || '🤖'}</span>` : `<img class="avatar ${cls}" src="${esc(a)}" alt="">`;
const vars = s => `--frame:${s.frame};--cell:${s.cell};--glow:${s.glow};--dice:${s.dice};--pip:${s.pip}`;
const HEX = { red: '#ef4444', green: '#22c55e', yellow: '#eab308', blue: '#3b82f6' };
const PAWNS = [
  'M15 16a7 7 0 1 1 6 0l7 20H8z',
  'M18 4a9 9 0 0 1 4 17c6 3 8 9 8 15H6c0-6 2-12 8-15a9 9 0 0 1 4-17z',
  'M18 2C8 16 6 22 6 27a12 11 0 0 0 24 0c0-5-2-11-12-25z',
  'M18 3l12 12-7 9 7 12H6l7-12-7-9z',
  'M18 2l13 14-13 22L5 16z',
  'M18 2c2 9 12 9 12 22a12 13 0 0 1-24 0c0-6 3-8 4-12 2 2 3 3 3 6 4-4 5-9 5-16z',
  'M5 36V10l8 9 5-15 5 15 8-9v26z',
  'M9 6h18v12h-4v8h7v10H6V26h7v-8H9z'
];
const pawnSvg = (color, skin) => `<svg viewBox="0 0 36 40"><path d="${PAWNS[skin.shape]}" fill="${HEX[color]}" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
const PIPS = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const diceHtml = v => Array.from({ length: 9 }, (_, i) => `<i class="${PIPS[v - 1].includes(i) ? 'on' : ''}"></i>`).join('');

// ---------- board ----------
const TRACK = [];
const line = (r, c, dr, dc, n) => { for (let i = 0; i < n; i++) TRACK.push([r + dr * i, c + dc * i]); };
line(6, 1, 0, 1, 5); line(5, 6, -1, 0, 6); line(0, 7, 0, 1, 2); line(1, 8, 1, 0, 5); line(6, 9, 0, 1, 6); line(7, 14, 1, 0, 2);
line(8, 13, 0, -1, 5); line(9, 8, 1, 0, 6); line(14, 7, 0, -1, 2); line(13, 6, -1, 0, 5); line(8, 5, 0, -1, 6); line(7, 0, -1, 0, 2);
const LANE = { red: k => [7, 1 + k], green: k => [1 + k, 7], yellow: k => [7, 13 - k], blue: k => [13 - k, 7] };
const BASE = { red: '1/1/7/7', green: '1/10/7/16', yellow: '10/10/16/16', blue: '10/1/16/7' };

function boardHtml(g, myId, skin) {
  const cells = {}, bases = {}, home = [];
  g.players.forEach(p => {
    if (p.out) return;
    p.tokens.forEach((t, i) => {
      const can = !!g.pending && p.id === myId && g.players[g.turn].id === myId && g.pending.movable.includes(i);
      const html = `<button class="pawn ${can ? 'can' : ''}" ${can ? `data-token="${i}"` : ''}>${pawnSvg(p.color, skin)}</button>`;
      if (t === -1) (bases[p.color] = bases[p.color] || []).push(html);
      else if (t === Engine.LAST) home.push(p.color);
      else { const [r, c] = t <= 50 ? TRACK[(Engine.STARTS[p.color] + t) % 52] : LANE[p.color](t - 51); (cells[r + ',' + c] = cells[r + ',' + c] || []).push(html); }
    });
  });
  let h = '';
  for (const color in BASE) h += `<div class="base ${color}" style="grid-area:${BASE[color]}">` +
    [0, 1, 2, 3].map(i => `<div class="slot">${bases[color]?.[i] || ''}</div>`).join('') + '</div>';
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
    if ((r < 6 || r > 8) && (c < 6 || c > 8)) continue;
    if (r >= 6 && r <= 8 && c >= 6 && c <= 8) continue;
    let cls = '';
    for (const col in LANE) {
      if ([0, 1, 2, 3, 4].some(k => String(LANE[col](k)) === r + ',' + c)) cls = col;
      if (String(TRACK[Engine.STARTS[col]]) === r + ',' + c) cls = col;
    }
    const idx = TRACK.findIndex(x => x[0] === r && x[1] === c);
    if (g.rules.safeCells && Engine.SAFE.includes(idx) && !cls) cls = 'safe';
    h += `<div class="cell ${cls}" style="grid-area:${r + 1}/${c + 1}">${(cells[r + ',' + c] || []).join('')}</div>`;
  }
  h += `<div class="centre">${home.length ? '🏠' + home.length : '🏠'}</div>`;
  return `<div class="board">${h}</div>`;
}

// ---------- game screen (online and offline) ----------
const myId = () => (offline ? 'me' : user.id);
const currentGame = () => (offline ? offline.game : match?.game);
function renderGame() {
  const g = currentGame();
  if (!g) return;
  page = 'game'; chrome();
  const skin = Skins.byId(user?.skin || store.get('ln_skin'));
  const turn = g.players[g.turn], mine = turn.id === myId() && !g.over;
  const rolled = g.lastRoll;
  $('#view').innerHTML = `<div style="${vars(skin)}">
    <div class="row"><button data-act="leave">✕ Leave</button><b id="clock"></b></div>
    <div class="playerbar">${g.players.map((p, i) => `<div class="${p.color} ${i === g.turn ? 'turn' : ''} ${p.out ? 'out' : ''}">
      ${esc(p.id === myId() ? 'You' : p.name)}<br>${Engine.homeCount(p)}/4 home · ${Engine.score(p)} pts</div>`).join('')}</div>
    ${boardHtml(g, myId(), skin)}
    <div class="controls"><div class="dice" id="dice">${diceHtml(rolled?.dice || 1)}</div>
      <div class="muted">${rolled ? esc(rolled.playerId === myId() ? 'You' : g.players.find(p => p.id === rolled.playerId)?.name) + ' rolled ' + rolled.dice : 'Game started'}</div>
      <button class="btn" data-act="roll" ${mine && !g.pending ? '' : 'disabled'}>${mine ? (g.pending ? 'Pick a token' : 'Roll dice') : 'Wait'}</button></div>
    ${offline ? '' : `<div class="emojis">${['👍', '😂', '😮', '😢', '🔥', '🎉', 'Good luck!', 'Well played!', 'Hurry up!'].map(e => `<button data-emoji="${e}">${e}</button>`).join('')}</div>`}
  </div>`;
  if (rolled && rolled.at !== seenRoll) { seenRoll = rolled.at; $('#dice').classList.add('a-' + skin.anim); diceSound(skin); }
  if (g.lastMove && g.lastMove.at !== seenMove) { seenMove = g.lastMove.at; if (g.lastMove.captured) { tone(120, 'sawtooth', 0.1, 0.25); } else tone(600, 'sine', 0.05); }
  clockTick();
}
function clockTick() {
  const g = currentGame(), el = $('#clock');
  if (!g || !el) return;
  const now = Date.now() + (offline ? 0 : offset);
  let t = offline ? 'Practice' : `⏱ ${Math.max(0, Math.ceil((g.deadline - now) / 1000))}s`;
  if (g.rules.durationMs) { const left = Math.max(0, g.startedAt + g.rules.durationMs - now); t += ` · ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')} left`; }
  if (g.rules.maxTurns) t += ` · turn ${Math.min(g.rules.maxTurns, (g.players.find(p => p.id === myId())?.turns || 0) + 1)}/25`;
  el.textContent = t;
}
setInterval(clockTick, 500);

function celebrate() {
  for (let i = 0; i < 70; i++) {
    const c = document.createElement('i');
    c.className = 'confetti';
    c.style.cssText = `left:${Math.random() * 100}vw;background:${Object.values(HEX)[i % 4]};animation-delay:${Math.random()}s`;
    document.body.append(c);
    setTimeout(() => c.remove(), 3800);
  }
}
function result(g, reward) {
  const won = !g.draw && g.ranking[0] === myId();
  if (won) { celebrate(); winSound(); }
  modal(`<h2>${won ? '🏆 You won!' : g.draw ? 'Draw' : 'Match over'}</h2>
    ${g.ranking.map((id, i) => { const p = g.players.find(x => x.id === id); return `<div class="row"><span>${i + 1}. ${esc(id === myId() ? 'You' : p.name)}${p.out ? ' (left)' : ''}</span><b>${Engine.score(p)} pts</b></div>`; }).join('')}
    ${offline ? '<p class="muted">Practice games give no coins.</p>' : `<p class="gold">+${reward || 0} coins</p>`}
    ${won ? '<button data-act="share">Share result</button> ' : ''}<button class="btn" data-act="done">OK</button>`);
}

// ---------- offline vs computer ----------
function startOffline(mode, size) {
  const names = ['You', 'Bot Asha', 'Bot Vikram', 'Bot Meera'];
  const players = names.slice(0, size).map((n, i) => ({ id: i ? 'bot' + i : 'me', name: n }));
  offline = { game: Engine.create(mode, players, null, Date.now()) };
  renderGame(); botStep();
}
function botStep() {
  clearTimeout(botStep.t);
  const o = offline;
  if (!o) return;
  const g = o.game;
  if (g.over) return;
  const p = g.players[g.turn];
  botStep.t = setTimeout(() => {
    if (offline !== o) return;
    const now = Date.now();
    if (p.id !== 'me') { g.pending ? Engine.move(g, p.id, Engine.bestMove(g), now) : Engine.roll(g, p.id, 1 + Math.floor(Math.random() * 6), now); afterOffline(); }
    else if (g.rules.durationMs && now - g.startedAt >= g.rules.durationMs) { Engine.tick(g, now); afterOffline(); }
    else botStep();
  }, p.id === 'me' ? 500 : 750);
}
function afterOffline() { renderGame(); if (offline.game.over) result(offline.game); else botStep(); }

// ---------- online ----------
function onMatch(m) {
  offset = m.serverNow - Date.now();
  const seated = m.seats.some(s => s.id === user.id && !s.left);
  if (finished.has(m.id)) return;
  if (!seated) { if (match?.id === m.id) { match = null; go('home'); } return; }
  if (match && match.id !== m.id && m.status === 'done') return;
  match = m; offline = null;
  if (m.status === 'open') { page = 'lobby'; return renderLobby(); }
  if (m.status === 'done') {
    finished.add(m.id);
    if (!m.game) { match = null; toast('No opponent found. Room closed.'); return go('home'); }
    renderGame();
    return Ads.show('match', () => result(m.game, m.rewards?.[user.id]));
  }
  renderGame();
}
function renderLobby() {
  chrome();
  run(async () => {
    const friends = match.code ? await api('friends') : [];
    if (page !== 'lobby' || !match) return;
    $('#view').innerHTML = `<div class="card" style="text-align:center"><h3>Waiting for players ${match.seats.length}/${match.size}</h3>
      ${match.code ? `<p>Room code</p><h1 class="gold">${esc(match.code)}</h1><button data-act="copy" data-text="${esc(match.code)}">Copy code</button>` : '<p class="muted">Finding an opponent…</p>'}
      ${match.seats.map(s => `<div class="row"><span class="who">${avatar(s.avatar)}${esc(s.name)}</span></div>`).join('')}
      <button data-act="leave">Cancel</button></div>
      ${friends.length ? `<div class="card"><h3>Invite friends</h3>${friends.map(f => `<div class="row"><span>${f.online ? '🟢' : '⚪'} ${esc(f.name)}</span><button data-invite="${f.id}">Invite</button></div>`).join('')}</div>` : ''}`;
  });
}
function connect() {
  events?.close();
  events = new EventSource('/api/events?token=' + encodeURIComponent(token));
  events.addEventListener('match', e => onMatch(JSON.parse(e.data)));
  events.addEventListener('emoji', e => { const d = JSON.parse(e.data); toast(d.from + ': ' + d.text); });
  events.addEventListener('note', () => run(refresh));
}
async function refresh() { user = await api('me'); store.set('ln_skin', user.skin); chrome(); }

// ---------- pages ----------
function chrome() {
  const inGame = page === 'game';
  $('#nav').hidden = !user || inGame;
  $('#coinBtn').hidden = $('#bellBtn').hidden = !user || inGame;
  $('#ad').hidden = !settings.adsEnabled || !['home', 'shop', 'referral', 'friends'].includes(page);
  $('#muteBtn').textContent = muted ? '🔇' : '🔊';
  if (user) { $('#coinText').textContent = user.coins; $('#bellDot').hidden = !user.notes.some(n => !n.read); }
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.go === page));
}
const back = '<button data-go="home">← Back</button>';
const claimRow = (type, a) => `<div class="row"><span>${esc(a.name)}<br><span class="muted">${Math.min(a.have, a.goal)}/${a.goal} · ${a.coins} coins</span></span>
  <button data-claim="${type}" data-id="${a.id || ''}" ${a.claimed || a.have < a.goal ? 'disabled' : ''}>${a.claimed ? '✓' : 'Claim'}</button></div>`;
let setup = { mode: 'classic', size: 2 }, boardType = 'all';

const pages = {
  auth: () => `<div class="card"><h3>Login</h3><form data-form="login">
      <input name="phone" inputmode="numeric" placeholder="Mobile number" required><input name="password" type="password" placeholder="Password" required><button class="btn">Login</button></form>
      <button data-go="forgot">Forgot password?</button></div>
    <div class="card"><h3>Create account</h3><form data-form="register">
      <input name="name" placeholder="Name" maxlength="20" required><input name="phone" inputmode="numeric" placeholder="10 digit mobile number" required>
      <input name="password" type="password" placeholder="Password (6+ characters)" required><input name="secretKey" placeholder="Secret key for password reset" required>
      <input name="referralCode" placeholder="Referral code (optional)" value="${esc(new URLSearchParams(location.search).get('ref') || '')}">
      <button class="btn">Create account</button></form></div>
    <div class="card"><button class="btn" data-go="practice">🤖 Play offline vs Computer</button> <button data-go="legal">Privacy & Terms</button></div>`,
  forgot: () => `<div class="card"><h3>Reset password</h3><form data-form="reset"><input name="phone" placeholder="Mobile number" required>
      <input name="secretKey" placeholder="Secret key" required><input name="password" type="password" placeholder="New password" required><button class="btn">Change password</button></form>
      <p class="muted">No secret key? Ask the admin.</p><form data-form="resetrequest"><input name="phone" placeholder="Mobile number" required><button>Request admin reset</button></form></div>${back}`,
  home: () => `${settings.notice ? `<div class="card">📢 ${esc(settings.notice)}</div>` : ''}
    ${user.activeMatch ? '<button class="mode" data-act="resume">▶ Return to your match</button>' : ''}
    ${user.canClaimDaily ? '<button class="mode" data-claim="daily">🎁 Claim daily reward</button>' : ''}
    ${Object.entries(Engine.MODES).map(([k, m]) => `<button class="mode" data-mode="${k}">${m.label}<small>${{ classic: 'First to bring all 4 tokens home', five: 'Highest score after 5 minutes', turns25: 'Highest score after 25 turns' }[k]}</small></button>`).join('')}
    <button class="mode" data-go="practice">🤖 Vs Computer<small>Practice, works without internet</small></button>
    <div class="card"><h3>Join private room</h3><form data-form="join"><input name="code" placeholder="Room code" required><button class="btn">Join</button></form></div>
    <div class="grid2">${[['tournaments', '🏟️ Tournaments'], ['rewards', '🎯 Rewards'], ['leaderboard', '🏅 Leaderboard'], ['trophies', '🏆 Trophy Room'], ['friends', '👥 Friends'], ['history', '📜 Match History'], ['support', '🎧 Help & Support'], ['settings', '⚙️ Settings'], ['legal', '📄 Privacy & Terms']].map(([p, t]) => `<button data-go="${p}">${t}</button>`).join('')}</div>`,
  play: () => `${back}<div class="card"><h3>${Engine.MODES[setup.mode].label}</h3><p>Players</p><div class="tabs">${[2, 3, 4].map(n => `<button class="choice ${setup.size === n ? 'on' : ''}" data-size="${n}">${n}</button>`).join('')}</div>
      <button class="btn" data-act="quick">Play online (free)</button></div>
    <div class="card"><h3>Private room with custom rules</h3><form data-form="room">
      <label class="muted">Tokens open at start<select name="startOpen"><option value="">Mode default</option><option value="0">0</option><option value="2">2</option><option value="4">4</option></select></label>
      <label class="muted">Turn time<select name="turnSec"><option value="">Mode default</option><option>15</option><option>30</option><option>60</option><option>90</option></select></label>
      <label class="muted">Safe cells<select name="safeCells"><option value="1">On</option><option value="0">Off</option></select></label>
      <label class="muted">Three sixes cancel turn<select name="tripleSix"><option value="1">On</option><option value="0">Off</option></select></label>
      <button class="btn">Create room</button></form></div>`,
  practice: () => `${user ? back : '<button data-go="auth">← Back</button>'}<div class="card"><h3>Vs Computer</h3><form data-form="practice">
      <select name="mode">${Object.entries(Engine.MODES).map(([k, m]) => `<option value="${k}">${m.label}</option>`).join('')}</select>
      <select name="size"><option value="2">1 computer</option><option value="3">2 computers</option><option value="4">3 computers</option></select><button class="btn">Start</button></form></div>`,
  shop: () => `<h3>Skin Shop</h3><p class="muted">Each pack: board, pawns, dice, roll animation and sound.</p><div class="grid2">${Skins.list.map(s => {
      const own = user.owned.includes(s.id), on = user.skin === s.id;
      return `<div class="card" style="${vars(s)}"><div class="preview" data-preview="${s.id}">${pawnSvg('red', s)}<div class="dice">${diceHtml(5)}</div>${pawnSvg('blue', s)}</div>
        <b>${s.name}</b><br><span class="gold">${s.price ? '🪙 ' + s.price : 'Free'}</span><br>
        <button class="${own ? '' : 'btn'}" data-skin="${s.id}" ${on ? 'disabled' : ''}>${on ? 'Equipped' : own ? 'Equip' : 'Buy'}</button></div>`; }).join('')}</div>`,
  wallet: async () => { const d = await api('meta'); return `<div class="card" style="text-align:center"><span class="muted">Coin balance</span><h1 class="gold">🪙 ${user.coins}</h1>
      <p class="muted">Coins are free and virtual. They cannot be bought, sold or withdrawn.</p>
      <button data-claim="daily" ${user.canClaimDaily ? 'class="btn"' : 'disabled'}>Daily reward</button>
      ${settings.adsEnabled ? `<button data-act="watch" ${user.adsLeft > 0 ? '' : 'disabled'}>Watch ad, +50 (${user.adsLeft} left)</button>` : ''}</div>
      <div class="card"><h3>History</h3>${d.history.map(t => `<div class="row"><span>${esc(t.reason)}<br><span class="muted">${new Date(t.at).toLocaleString()}</span></span><b class="${t.amount > 0 ? 'gold' : ''}">${t.amount > 0 ? '+' : ''}${t.amount}</b></div>`).join('') || '<p class="muted">Nothing yet</p>'}</div>`; },
  rewards: async () => { const d = await api('meta'); const s = d.season; return `${back}
      <div class="card"><h3>Daily streak: ${user.streak} day(s)</h3><p class="muted">Day 1 to 7: ${d.daily.join(', ')} coins</p><button class="btn" data-claim="daily" ${user.canClaimDaily ? '' : 'disabled'}>Claim today</button></div>
      <div class="card"><h3>${esc(s.name)}</h3><p class="muted">Ends ${esc(s.ends)}</p>${claimRow('season', { ...s, name: `Win ${s.goal} matches` })}</div>
      <div class="card"><h3>Weekly missions</h3>${d.missions.map(a => claimRow('mission', a)).join('')}</div>
      <div class="card"><h3>Achievements</h3>${d.achievements.map(a => claimRow('achievement', a)).join('')}</div>`; },
  leaderboard: async () => { const list = await api('leaderboard?type=' + boardType); return `${back}<div class="tabs">${['weekly', 'all'].map(t => `<button class="choice ${boardType === t ? 'on' : ''}" data-board="${t}">${t === 'all' ? 'All time' : 'Weekly'}</button>`).join('')}</div>
      <div class="card">${list.map((p, i) => `<div class="row"><span class="who"><b>${i + 1}</b>${avatar(p.avatar)}${esc(p.name)} <span class="muted">Lv ${p.level}</span></span><span>${p.wins} wins ${p.id !== user.id ? `<button data-player="${p.id}">⋯</button>` : ''}</span></div>`).join('') || '<p class="muted">No wins yet</p>'}</div>`; },
  trophies: async () => { const d = await api('meta'); return `${back}<div class="card"><h3>Trophies</h3>${user.trophies.map(t => `<div class="row">🏆 ${esc(t.name)}</div>`).join('') || '<p class="muted">Win a tournament or season to fill this.</p>'}</div>
      <div class="card"><h3>Badges</h3>${d.achievements.map(a => `<div class="row" style="opacity:${a.have >= a.goal ? 1 : .35}">🎖️ ${esc(a.name)}</div>`).join('')}</div>
      <div class="card"><h3>Unlocked skins</h3>${user.owned.map(id => `<div class="row">🎨 ${esc(Skins.byId(id).name)}</div>`).join('')}</div>`; },
  history: () => `${back}<div class="card"><h3>Match History</h3>${user.history.map(h => `<div class="row"><span><b>${h.result}</b> · ${Engine.MODES[h.mode].label}<br><span class="muted">vs ${h.players.map(esc).join(', ')} · ${h.score} pts · +${h.coins} coins<br>${new Date(h.at).toLocaleString()}</span></span>${h.stars ? `<span class="gold">${'★'.repeat(h.stars)}</span>` : `<button data-review="${h.matchId}">Review</button>`}</div>`).join('') || '<p class="muted">No online matches yet</p>'}</div>`,
  friends: async () => { const list = await api('friends'); return `${back}<div class="card"><h3>Your friend code: <span class="gold">${user.friendCode}</span></h3><form data-form="friend"><input name="code" placeholder="Friend's code" required><button class="btn">Add friend</button></form></div>
      <div class="card">${list.map(f => `<div class="row"><span class="who">${avatar(f.avatar)}<span>${f.online ? '🟢' : '⚪'} ${esc(f.name)}<br><span class="muted">Lv ${f.level} · ${f.stats.wins} wins</span></span></span><button data-player="${f.id}">⋯</button></div>`).join('') || '<p class="muted">No friends yet</p>'}</div>`; },
  tournaments: async () => { const list = await api('tournaments'); return `${back}<div class="card"><h3>Friendly tournaments</h3><p class="muted">Free knockout, 25 Turn matches. Winner gets 1000 coins and a trophy.</p><div class="grid2"><button class="btn" data-newcup="4">New 4 player</button><button class="btn" data-newcup="8">New 8 player</button></div></div>
      ${list.map(t => { const joined = t.players.includes(user.id); return `<div class="card"><b>${esc(t.name)}</b> <span class="muted">${t.players.length}/${t.size} · ${t.status}${t.round ? ' · round ' + t.round : ''}</span><p class="muted">${t.names.map(esc).join(', ')}</p>
        ${t.winner ? '🏆 ' + esc(t.winner) : t.status === 'open' && !joined ? `<button data-cup="${t.id}" data-do="join">Join</button>` : t.status === 'running' && joined ? `<button class="btn" data-cup="${t.id}" data-do="play">Play my match</button>` : ''}</div>`; }).join('')}`; },
  referral: () => `<div class="card" style="text-align:center"><h3>Invite friends</h3><h1 class="gold">${user.friendCode}</h1>
      <p class="muted">You get 200 coins when an invited friend finishes a first online match.</p>
      <p>${user.referralCount} friend(s) rewarded</p><button class="btn" data-act="invite">Share invite link</button></div>`,
  profile: () => `<div class="card" style="text-align:center">${avatar(user.avatar, 'big')}<h3>${esc(user.name)} · Level ${user.level}</h3>
      <div class="grid2"><div>Games<br><b>${user.stats.games}</b></div><div>Wins<br><b>${user.stats.wins}</b></div><div>Win rate<br><b>${user.stats.games ? Math.round(100 * user.stats.wins / user.stats.games) : 0}%</b></div><div>Captures<br><b>${user.stats.captures}</b></div></div>
      <p class="muted">Favourite skin: ${esc(Skins.byId(user.skin).name)}</p></div>
    <div class="card"><h3>Profile picture</h3><div class="tabs">${Object.keys(AVATARS).map(a => `<button data-avatar="${a}" class="choice ${user.avatar === a ? 'on' : ''}">${AVATARS[a]}</button>`).join('')}</div>
      <label class="muted">Upload from phone<input type="file" accept="image/*" id="photo"></label>
      <form data-form="name"><input name="name" value="${esc(user.name)}" maxlength="20"><button class="btn">Save name</button></form></div>
    <button data-go="settings">⚙️ Settings</button> <button data-act="logout">Logout</button>`,
  notes: async () => { const list = user.notes; await api('notes/read', {}).then(u => { user = u; chrome(); }); return `${back}<div class="card"><h3>Notifications</h3>${list.map(n => `<div class="row"><span>${esc(n.text)}<br><span class="muted">${new Date(n.at).toLocaleString()}</span></span>${n.room ? `<button data-room="${esc(n.room)}">Join</button>` : n.tournament ? '<button data-go="tournaments">Open</button>' : ''}</div>`).join('') || '<p class="muted">Nothing yet</p>'}</div>`; },
  settings: () => `${user ? back : ''}<div class="card"><h3>Settings</h3><div class="row"><span>Sound</span><button data-act="mute">${muted ? 'Off' : 'On'}</button></div><p class="muted">Settings never show ads.</p></div>`,
  support: async () => { const list = await api('chat'); return `${back}<div class="card"><h3>FAQ</h3><p><b>How do I get coins?</b><br><span class="muted">Daily reward, matches, missions, achievements and referrals.</span></p><p><b>Internet dropped?</b><br><span class="muted">Open the app again and you return to the match. Turns keep running while you are away.</span></p></div>
      <div class="card"><h3>Chat with support</h3>${list.map(c => `<div class="row"><span><b>${c.from === 'admin' ? 'Support' : 'You'}:</b> ${esc(c.text)}</span></div>`).join('')}<form data-form="chat"><input name="text" placeholder="Message or problem" required><button class="btn">Send</button></form>
      ${settings.telegramUrl ? `<p><a style="color:var(--gold)" href="${esc(settings.telegramUrl)}" target="_blank" rel="noopener">Telegram help centre</a></p>` : ''}</div>`; },
  legal: () => `${user ? back : '<button data-go="auth">← Back</button>'}<div class="card"><h3>Privacy Policy</h3><p class="muted">We store your name, mobile number, hashed password, profile picture, game history and messages to run the game. Other players see your name, picture and game stats. If ads are turned on, the ad provider may collect device data. Ask support to delete your account and data.</p>
      <h3>Terms</h3><p class="muted">Coins are free virtual items with no money value. They cannot be bought, sold, transferred or withdrawn. No betting or cash prizes. Do not cheat, abuse others or upload offensive pictures. Accounts that do may be blocked.</p></div>`
};

async function go(p) {
  if (!user && !['auth', 'forgot', 'practice', 'legal'].includes(p)) p = 'auth';
  page = p; clearInterval(poll); closeModal(); chrome();
  const html = await pages[p]();
  if (page !== p) return;
  $('#view').innerHTML = html; chrome(); window.scrollTo(0, 0);
  if (p === 'tournaments' || p === 'support') poll = setInterval(() => {
    if ($('#view').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    run(async () => { const h = await pages[p](); if (page === p) $('#view').innerHTML = h; });
  }, 5000);
}
function logout() { token = null; user = null; match = null; events?.close(); store.set('ln_token', null); go('auth'); }

// ---------- events ----------
const act = {
  roll() {
    if (offline) { Engine.roll(offline.game, 'me', 1 + Math.floor(Math.random() * 6), Date.now()); return afterOffline(); }
    return api(`match/${match.id}/roll`, {});
  },
  async leave() {
    if (match?.status !== 'open' && !confirm('Leave this match?')) return;
    if (offline) { offline = null; return go(user ? 'home' : 'auth'); }
    const id = match.id; finished.add(id);
    await api(`match/${id}/leave`, {}); match = null; await refresh(); go('home');
  },
  async done() { closeModal(); offline = null; match = null; if (user) await refresh(); go(user ? 'home' : 'auth'); },
  async resume() { onMatch(await api('match/' + user.activeMatch)); },
  async quick() { onMatch(await api('match/quick', setup)); },
  copy: el => navigator.clipboard.writeText(el.dataset.text).then(() => toast('Copied')),
  share: () => share(`I won a LudoNova match! Play with me: ${location.origin}/?ref=${user?.friendCode || ''}`),
  invite: () => share(`Play LudoNova with me: ${location.origin}/?ref=${user.friendCode}`),
  watch: () => Ads.show('reward', async () => { user = await api('ad-reward', {}); go('wallet'); }),
  mute() { muted = !muted; store.set('ln_muted', muted ? '1' : '0'); chrome(); if (page === 'settings') go('settings'); },
  logout
};
function share(text) { return navigator.share ? navigator.share({ text }).catch(() => {}) : navigator.clipboard.writeText(text).then(() => toast('Copied')); }
$('#muteBtn').onclick = act.mute;

document.addEventListener('click', e => {
  const el = e.target.closest('button,[data-preview]');
  if (!el || el.disabled) return;
  const d = el.dataset;
  run(async () => {
    if (d.go) return go(d.go);
    if (d.act) return act[d.act](el);
    if (d.token !== undefined) {
      if (offline) { Engine.move(offline.game, 'me', Number(d.token), Date.now()); return afterOffline(); }
      return api(`match/${match.id}/move`, { token: Number(d.token) });
    }
    if (d.emoji) return api(`match/${match.id}/emoji`, { text: d.emoji });
    if (d.preview) { const s = Skins.byId(d.preview), die = el.querySelector('.dice'); die.classList.remove('a-' + s.anim); void die.offsetWidth; die.classList.add('a-' + s.anim); return diceSound(s); }
    if (d.mode) { setup.mode = d.mode; return go('play'); }
    if (d.size) { setup.size = Number(d.size); return go('play'); }
    if (d.board) { boardType = d.board; return go('leaderboard'); }
    if (d.claim) { user = await api('claim', { type: d.claim, id: d.id }); tone(900); toast('Coins added'); const p = page; return d.claim === 'daily' ? go(p) : Ads.show('wallet', () => go(p)); }
    if (d.skin) {
      const s = Skins.byId(d.skin), buying = !user.owned.includes(s.id);
      if (buying && !confirm(`Buy ${s.name} for ${s.price} coins?`)) return;
      user = await api('shop', { id: s.id }); store.set('ln_skin', user.skin);
      return Ads.show(buying ? 'purchase' : 'theme', () => go('shop'));
    }
    if (d.avatar) { user = await api('profile', { avatar: d.avatar }); return Ads.show('profile', () => go('profile')); }
    if (d.invite) { await api('match/invite', { id: d.invite }); return toast('Invite sent'); }
    if (d.room) return onMatch(await api('match/join', { code: d.room }));
    if (d.player) return modal(`<h3>Player options</h3><button data-block="${d.player}">Block</button> <button data-report="${d.player}">Report</button> <button data-act="close">Close</button>`);
    if (d.block) { await api('block', { id: d.block }); toast('Player blocked'); return go(page); }
    if (d.report) { const text = prompt('What is wrong? (name, photo, behaviour)'); if (text) { await api('report', { id: d.report, text }); toast('Report sent'); } return closeModal(); }
    if (d.review) return modal(`<h3>Rate this match</h3><form data-form="feedback"><input type="hidden" name="matchId" value="${d.review}"><select name="stars">${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select><input name="text" placeholder="Feedback (optional)" maxlength="300"><button class="btn">Send</button></form><button data-act="close">Close</button>`);
    if (d.newcup) { await api('tournaments', { size: Number(d.newcup) }); return go('tournaments'); }
    if (d.cup) { const out = await api(`tournaments/${d.cup}/${d.do}`, {}); return d.do === 'play' ? onMatch(out) : go('tournaments'); }
  });
});
act.close = closeModal;

document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target, f = Object.fromEntries(new FormData(form)), type = form.dataset.form;
  run(async () => {
    if (type === 'login' || type === 'register') {
      const d = await api(type, f); token = d.token; user = d.user; store.set('ln_token', token); connect(); return go('home');
    }
    if (type === 'reset') { await api('reset-password', f); toast('Password changed'); return go('auth'); }
    if (type === 'resetrequest') { await api('reset-request', f); return toast('Request sent to admin'); }
    if (type === 'join') return onMatch(await api('match/join', f));
    if (type === 'room') {
      const rules = { safeCells: f.safeCells === '1', tripleSix: f.tripleSix === '1' };
      if (f.startOpen) rules.startOpen = Number(f.startOpen);
      if (f.turnSec) rules.turnSec = Number(f.turnSec);
      return onMatch(await api('match/room', { ...setup, rules }));
    }
    if (type === 'practice') return startOffline(f.mode, Number(f.size));
    if (type === 'feedback') { user = await api('feedback', f); toast('Thank you'); return go('history'); }
    if (type === 'friend') { await api('friends', f); toast('Friend added'); return go('friends'); }
    if (type === 'chat') { await api('chat', f); form.reset(); return go('support'); }
    if (type === 'name') { user = await api('profile', f); return Ads.show('profile', () => go('profile')); }
  });
});

document.addEventListener('change', e => {
  if (e.target.id !== 'photo' || !e.target.files[0]) return;
  const url = URL.createObjectURL(e.target.files[0]), img = new Image();
  img.onload = () => run(async () => {
    const cv = document.createElement('canvas'), side = Math.min(img.width, img.height);
    cv.width = cv.height = 256;
    cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
    URL.revokeObjectURL(url);
    user = await api('profile', { image: cv.toDataURL('image/jpeg', 0.85) });
    Ads.show('profile', () => go('profile'));
  });
  img.onerror = () => toast('Could not read this image');
  img.src = url;
});

(async function boot() {
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  try {
    settings = await api('settings');
    if (token) { await refresh(); connect(); }
  } catch { if (!navigator.onLine) toast('Offline: you can play vs Computer'); }
  if (settings.splashImage) { modal(`<img src="${esc(settings.splashImage)}" style="max-width:100%">`); await new Promise(r => setTimeout(r, 2000)); }
  go(user ? 'home' : navigator.onLine ? 'auth' : 'practice');
})();
