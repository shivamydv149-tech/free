// LudoNova server. Free virtual coins only: no deposits, withdrawals, entry fees or cash prizes.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Engine = require('./public/engine');
const Skins = require('./public/skins');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || __dirname;
const DB_FILE = path.join(DATA_DIR, 'data.json');
const UPLOADS = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

const START_COINS = 500;
const DAILY = [100, 120, 140, 160, 200, 250, 400];
const REWARD = { win: 100, complete: 25, firstDaily: 50, referral: 200, tournament: 1000, ad: 50 };
const AD_DAILY_LIMIT = 5;
const ACHIEVEMENTS = [
  { id: 'first_win', name: 'First Win', stat: 'wins', goal: 1, coins: 100 },
  { id: 'wins10', name: 'Winner x10', stat: 'wins', goal: 10, coins: 300 },
  { id: 'wins50', name: 'Ludo Master', stat: 'wins', goal: 50, coins: 500 },
  { id: 'games25', name: 'Regular Player', stat: 'games', goal: 25, coins: 200 },
  { id: 'cap50', name: 'Token Hunter', stat: 'captures', goal: 50, coins: 300 },
  { id: 'streak7', name: '7 Day Streak', stat: 'bestStreak', goal: 7, coins: 200 }
];
const MISSIONS = [
  { id: 'm_play', name: 'Play 10 matches', stat: 'games', goal: 10, coins: 200 },
  { id: 'm_win', name: 'Win 3 matches', stat: 'wins', goal: 3, coins: 250 },
  { id: 'm_cap', name: 'Capture 10 tokens', stat: 'captures', goal: 10, coins: 150 }
];

// ---------- storage ----------
const fresh = { users: [], matches: [], tournaments: [], tx: [], chats: [], reports: [], resets: [],
  settings: { notice: '', telegramUrl: '', splashImage: '', adsEnabled: false,
    season: { name: 'Winter Season', goal: 15, coins: 1000, ends: '2027-01-31' } } };
let db = fresh;
if (fs.existsSync(DB_FILE)) {
  const old = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  if (old.deposits || old.withdrawals) fs.copyFileSync(DB_FILE, DB_FILE + '.cash-backup-' + Date.now());
  db = Object.assign({}, fresh, {
    users: old.users || [], chats: old.chats || [], tx: old.tx || [], tournaments: old.tournaments || [],
    reports: old.reports || [], resets: old.resets || [], admin: old.admin,
    matches: (old.matches || []).filter(m => m.seats),
    settings: Object.assign({}, fresh.settings, {
      notice: old.settings?.notice || '', telegramUrl: old.settings?.telegramUrl || '',
      splashImage: old.settings?.splashImage || '', adsEnabled: !!old.settings?.adsEnabled,
      season: old.settings?.season || fresh.settings.season })
  });
}
let saveTimer = null;
function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db));
  fs.renameSync(DB_FILE + '.tmp', DB_FILE);
}
function save() { if (!saveTimer) saveTimer = setTimeout(flush, 200); }
['SIGINT', 'SIGTERM'].forEach(s => process.on(s, () => { flush(); process.exit(0); }));

// ---------- helpers ----------
const newId = p => p + crypto.randomBytes(6).toString('hex').toUpperCase();
const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // IST
const week = () => Math.floor((Date.now() + 5.5 * 3600e3 + 3 * 864e5) / (7 * 864e5)); // Monday based
function fail(msg, status = 400) { const e = new Error(msg); e.status = status; throw e; }

function hash(v) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(v), salt, 64).toString('hex');
}
function verify(v, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!key) return false;
  const a = Buffer.from(key, 'hex'), b = crypto.scryptSync(String(v), salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Admin password: ADMIN_PASS, else a random one printed once. Old default passwords are replaced.
if (process.env.ADMIN_PASS) {
  db.admin = { username: process.env.ADMIN_USER || 'admin', passwordHash: hash(process.env.ADMIN_PASS) };
} else if (!db.admin?.passwordHash || verify('ludolona123', db.admin.passwordHash) || verify('admin123', db.admin.passwordHash)) {
  const pass = crypto.randomBytes(9).toString('base64url');
  db.admin = { username: process.env.ADMIN_USER || 'admin', passwordHash: hash(pass) };
  console.log(`\nNEW ADMIN LOGIN -> username: ${db.admin.username}  password: ${pass}  (shown only once)\n`);
}
let SECRET = process.env.USER_TOKEN_SECRET;
if (!SECRET) {
  const f = path.join(DATA_DIR, 'token.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  SECRET = fs.readFileSync(f, 'utf8').trim();
}
const sign = body => crypto.createHmac('sha256', SECRET).update(body).digest('hex');
function makeToken(u) {
  const body = u.id + '.' + (Date.now() + 30 * 864e5);
  return body + '.' + sign(body + u.password);
}
function userFromToken(token) {
  const [id, exp, sig] = String(token || '').split('.');
  const u = db.users.find(x => x.id === id);
  if (!u || !sig || !(Number(exp) > Date.now())) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(id + '.' + exp + u.password));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? u : null;
}

// Fill in fields for new accounts and accounts carried over from the old app.
function upgrade(u) {
  const d = { coins: START_COINS, friendCode: u.referralCode || code(), referredBy: null, referralCount: 0,
    stats: { games: 0, wins: 0, captures: 0, bestStreak: 0 }, streak: 0, lastClaim: '', lastPlayed: '',
    owned: ['classic'], skin: 'classic', avatar: 'a1', friends: [], blockedIds: [], notes: [], claimed: [],
    weekly: { week: week(), games: 0, wins: 0, captures: 0, claimed: [] },
    season: { name: '', wins: 0, claimed: false }, history: [], ads: { day: '', count: 0 }, trophies: [] };
  for (const k in d) if (u[k] === undefined) u[k] = d[k];
  for (const k of ['depositBalance', 'winningBalance', 'lockedBalance', 'referralEarnings', 'balance', 'isSpecial']) delete u[k];
  if (!u.avatar) u.avatar = 'a1';
  return u;
}
db.users.forEach(upgrade);
// The old app stored plain-text passwords for some users and a referral code in referredBy.
for (const u of db.users) {
  if (u.password && !String(u.password).includes(':')) u.password = hash(u.password);
  const ref = u.referredBy && db.users.find(x => x.friendCode === u.referredBy);
  if (ref) u.referredBy = ref.id;
}
function roll_periods(u) {
  if (u.weekly.week !== week()) u.weekly = { week: week(), games: 0, wins: 0, captures: 0, claimed: [] };
  if (u.season.name !== db.settings.season.name) u.season = { name: db.settings.season.name, wins: 0, claimed: false };
}
function coins(u, amount, reason) {
  u.coins += amount;
  db.tx.push({ id: newId('X'), userId: u.id, amount, reason, at: Date.now() });
  if (db.tx.length > 20000) db.tx.splice(0, db.tx.length - 20000);
}
function note(u, text, data) {
  u.notes.unshift(Object.assign({ id: newId('N'), text, at: Date.now(), read: false }, data));
  u.notes.length = Math.min(u.notes.length, 30);
  push(u.id, 'note', {});
}
const user = id => db.users.find(u => u.id === id);
const publicUser = u => ({ id: u.id, name: u.name, avatar: u.avatar, level: level(u), stats: u.stats, skin: u.skin, online: streams.has(u.id) });
const level = u => 1 + Math.floor(Math.sqrt((u.stats.games * 10 + u.stats.wins * 30) / 50));
function me(u) {
  roll_periods(u);
  const { password, secretKeyHash, ...rest } = u;
  const active = db.matches.find(m => m.status !== 'done' && m.seats.some(s => s.id === u.id && !s.left));
  return Object.assign(rest, {
    level: level(u), activeMatch: active?.id || null, canClaimDaily: u.lastClaim !== today(),
    adsLeft: AD_DAILY_LIMIT - (u.ads.day === today() ? u.ads.count : 0)
  });
}
function saveImage(data, prefix) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m || m[2].length > 2_000_000) fail('Choose a PNG, JPG or WEBP image under 1.4 MB');
  const name = `${prefix}-${newId('I')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  fs.writeFileSync(path.join(UPLOADS, name), Buffer.from(m[2], 'base64'));
  return '/uploads/' + name;
}

// ---------- live updates (Server-Sent Events) ----------
const streams = new Map(); // userId -> Set(res)
function push(userId, event, data) {
  for (const res of streams.get(userId) || []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
const view = m => ({ id: m.id, mode: m.mode, status: m.status, size: m.size, code: m.code, host: m.seats[0]?.id,
  seats: m.seats, game: m.game, rewards: m.rewards || null, serverNow: Date.now() });
function broadcast(m) { m.seats.forEach(s => push(s.id, 'match', view(m))); }

// ---------- matches ----------
const busy = id => db.matches.some(m => m.status !== 'done' && m.seats.some(s => s.id === id && !s.left));
const seat = u => ({ id: u.id, name: u.name, avatar: u.avatar });
function newMatch(u, { mode, size, isPrivate, rules }) {
  if (!Engine.MODES[mode]) fail('Invalid game mode');
  if (![2, 3, 4].includes(size)) fail('Choose 2, 3 or 4 players');
  const m = { id: newId('M'), mode, size, code: isPrivate ? code() : '', rules: isPrivate ? rules : null,
    status: 'open', seats: [seat(u)], game: null, createdAt: Date.now() };
  db.matches.push(m);
  return m;
}
function start(m) {
  m.status = 'active';
  m.game = Engine.create(m.mode, m.seats, m.rules, Date.now());
}
function join(m, u) {
  if (!m || m.status !== 'open') fail('This room is no longer open', 404);
  if (busy(u.id)) fail('Finish or leave your current match first');
  const hostBlocked = m.seats.some(s => user(s.id)?.blockedIds.includes(u.id));
  if (hostBlocked) fail('You cannot join this room');
  m.seats.push(seat(u));
  if (m.seats.length === m.size) start(m);
}

function settle(m) {
  if (m.status === 'done') return;
  m.status = 'done';
  m.doneAt = Date.now();
  const g = m.game;
  m.rewards = {};
  const winnerId = g.draw ? null : g.ranking[0];
  for (const p of g.players) {
    const u = user(p.id);
    if (!u) continue;
    roll_periods(u);
    if (p.out) { m.rewards[p.id] = 0; continue; } // leaving early earns nothing
    const before = u.coins;
    const first = u.stats.games === 0;
    u.stats.games++; u.weekly.games++;
    u.stats.captures += p.captures; u.weekly.captures += p.captures;
    // Rewards need real play (3+ turns) so leaving instantly cannot be used to farm coins.
    const real = g.players.every(x => x.turns >= 3);
    if (real) coins(u, REWARD.complete, 'Match completed');
    if (real && u.lastPlayed !== today()) { coins(u, REWARD.firstDaily, 'First game of the day'); u.lastPlayed = today(); }
    if (p.id === winnerId && real) {
      u.stats.wins++; u.weekly.wins++; u.season.wins++;
      coins(u, REWARD.win, 'Match won');
    }
    if (first && u.referredBy && real) {
      const r = user(u.referredBy);
      if (r) { r.referralCount++; coins(r, REWARD.referral, 'Referral: ' + u.name); note(r, `${u.name} played a first match. +${REWARD.referral} coins`); }
    }
    m.rewards[p.id] = u.coins - before;
  }
  for (const p of g.players) {
    const u = user(p.id);
    if (!u) continue;
    u.history.unshift({ matchId: m.id, at: m.doneAt, mode: m.mode, result: p.out ? 'Left' : p.id === winnerId ? 'Won' : g.draw ? 'Draw' : 'Lost',
      score: Engine.score(p), captures: p.captures, coins: m.rewards[p.id], players: g.players.filter(x => x !== p).map(x => x.name) });
    u.history.length = Math.min(u.history.length, 30);
  }
  if (m.tournamentId) advance(m, winnerId || g.ranking[0]);
}

// ---------- friendly tournaments (free knockout, 4 or 8 players) ----------
function pairUp(t, ids) {
  t.round++;
  t.matches = [];
  for (let i = 0; i < ids.length; i += 2) {
    const [a, b] = [user(ids[i]), user(ids[i + 1])];
    const m = { id: newId('M'), mode: 'turns25', size: 2, code: '', status: 'open', seats: [seat(a), seat(b)],
      game: null, createdAt: Date.now(), tournamentId: t.id, ready: [] };
    db.matches.push(m);
    t.matches.push({ id: m.id, winner: null });
    [a, b].forEach(u => note(u, `${t.name}: round ${t.round} is ready. Press Play within 5 minutes.`, { tournament: t.id }));
  }
}
function advance(m, winnerId) {
  const t = db.tournaments.find(x => x.id === m.tournamentId);
  const slot = t?.matches.find(x => x.id === m.id);
  if (!slot || slot.winner) return;
  slot.winner = winnerId;
  if (t.matches.some(x => !x.winner)) return;
  const winners = t.matches.map(x => x.winner);
  if (winners.length > 1) return pairUp(t, winners);
  t.status = 'done'; t.winner = winners[0];
  const u = user(winners[0]);
  u.trophies.push({ name: t.name, at: Date.now() });
  coins(u, REWARD.tournament, 'Tournament winner: ' + t.name);
  note(u, `You won ${t.name}! +${REWARD.tournament} coins`);
}

setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const m of db.matches) {
    if (m.status === 'active' && Engine.tick(m.game, now)) {
      changed = true;
      if (m.game.over) settle(m);
      broadcast(m);
    } else if (m.status === 'open' && m.tournamentId && now - m.createdAt > 5 * 60000) {
      // Whoever pressed Play advances; if nobody did, the first seat advances.
      m.status = 'done'; changed = true;
      advance(m, m.ready[0] || m.seats[0].id);
    } else if (m.status === 'open' && !m.tournamentId && now - m.createdAt > (m.code ? 15 : 2) * 60000) {
      m.status = 'done'; m.expired = true; changed = true; broadcast(m);
    }
  }
  const before = db.matches.length;
  db.matches = db.matches.filter(m => m.status !== 'done' || now - (m.doneAt || m.createdAt) < 14 * 864e5);
  if (changed || before !== db.matches.length) save();
}, 1000);

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '3mb' }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' }); next(); });
app.use('/uploads', express.static(UPLOADS));
app.use(express.static(path.join(__dirname, 'public')));

const hits = new Map();
function limit(req, max = 15) {
  const k = req.ip + req.path, now = Date.now();
  const list = (hits.get(k) || []).filter(t => now - t < 60000);
  if (list.length >= max) fail('Too many attempts. Wait a minute.', 429);
  list.push(now); hits.set(k, list);
}
const wrap = fn => (req, res, next) => { try { const out = fn(req, res); if (out !== undefined) res.json(out); } catch (e) { next(e); } };
const open = (method, url, fn) => app[method](url, wrap(fn));
const authed = (method, url, fn) => app[method](url, wrap((req, res) => {
  const u = userFromToken(req.headers['x-user-token']);
  if (!u) fail('Please log in again', 401);
  if (u.blocked) fail('This account is blocked', 403);
  roll_periods(u);
  const out = fn(req, u, res);
  if (method !== 'get') save();
  return out;
}));

open('get', '/api/settings', () => db.settings);
open('post', '/api/register', req => {
  limit(req, 8);
  const { name, phone, password, secretKey, referralCode } = req.body || {};
  const n = String(name || '').trim().slice(0, 20), ph = String(phone || '').trim();
  if (!n || !/^\d{10}$/.test(ph)) fail('Enter your name and a 10 digit mobile number');
  if (String(password || '').length < 6) fail('Password needs at least 6 characters');
  if (String(secretKey || '').trim().length < 4) fail('Secret key needs at least 4 characters');
  if (db.users.some(u => u.phone === ph)) fail('This number is already registered');
  const ref = db.users.find(u => u.friendCode === String(referralCode || '').trim().toUpperCase());
  const u = upgrade({ id: newId('U'), name: n, phone: ph, password: hash(password), secretKeyHash: hash(String(secretKey).trim()), coins: 0, referredBy: ref?.id || null });
  db.users.push(u);
  coins(u, START_COINS, 'Welcome bonus');
  save();
  return { token: makeToken(u), user: me(u) };
});
open('post', '/api/login', req => {
  limit(req);
  const u = db.users.find(x => x.phone === String(req.body.phone || '').trim());
  if (!u || !verify(req.body.password || '', u.password)) fail('Wrong mobile number or password', 401);
  if (u.blocked) fail('This account is blocked', 403);
  return { token: makeToken(u), user: me(u) };
});
open('post', '/api/reset-password', req => {
  limit(req, 5);
  const u = db.users.find(x => x.phone === String(req.body.phone || '').trim());
  if (String(req.body.password || '').length < 6) fail('Password needs at least 6 characters');
  if (!u || !verify(String(req.body.secretKey || '').trim(), u.secretKeyHash)) fail('Mobile number or secret key is wrong', 401);
  u.password = hash(req.body.password); save();
  return { ok: true };
});
open('post', '/api/reset-request', req => {
  limit(req, 3);
  const phone = String(req.body.phone || '').trim().slice(0, 15);
  if (!phone) fail('Enter your mobile number');
  if (!db.resets.some(r => r.phone === phone)) db.resets.push({ phone, at: Date.now() });
  save();
  return { ok: true };
});

app.get('/api/events', (req, res) => {
  const u = userFromToken(req.query.token);
  if (!u || u.blocked) return res.status(401).end();
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\n');
  if (!streams.has(u.id)) streams.set(u.id, new Set());
  streams.get(u.id).add(res);
  const m = db.matches.find(x => x.status !== 'done' && x.seats.some(s => s.id === u.id && !s.left));
  if (m && !m.tournamentId) push(u.id, 'match', view(m));
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    streams.get(u.id)?.delete(res);
    if (!streams.get(u.id)?.size) streams.delete(u.id);
  });
});

authed('get', '/api/me', (req, u) => me(u));
authed('get', '/api/meta', (req, u) => ({
  achievements: ACHIEVEMENTS.map(a => ({ ...a, have: u.stats[a.stat], claimed: u.claimed.includes(a.id) })),
  missions: MISSIONS.map(a => ({ ...a, have: u.weekly[a.stat], claimed: u.weekly.claimed.includes(a.id) })),
  season: { ...db.settings.season, have: u.season.wins, claimed: u.season.claimed },
  daily: DAILY, history: db.tx.filter(t => t.userId === u.id).slice(-30).reverse()
}));
authed('post', '/api/claim', (req, u) => {
  const { type, id } = req.body;
  if (type === 'daily') {
    if (u.lastClaim === today()) fail('Already claimed today');
    const yesterday = new Date(Date.parse(today()) - 864e5).toISOString().slice(0, 10);
    u.streak = u.lastClaim === yesterday ? u.streak + 1 : 1;
    u.lastClaim = today();
    u.stats.bestStreak = Math.max(u.stats.bestStreak, u.streak);
    coins(u, DAILY[(u.streak - 1) % 7], `Daily reward (day ${u.streak})`);
  } else if (type === 'season') {
    const s = db.settings.season;
    if (u.season.claimed || u.season.wins < s.goal || today() > s.ends) fail('Season reward is not available');
    u.season.claimed = true;
    u.trophies.push({ name: s.name + ' badge', at: Date.now() });
    coins(u, s.coins, s.name + ' reward');
  } else {
    const list = type === 'mission' ? MISSIONS : ACHIEVEMENTS;
    const bag = type === 'mission' ? u.weekly : u;
    const a = list.find(x => x.id === id);
    const have = a && (type === 'mission' ? u.weekly : u.stats)[a.stat];
    if (!a || have < a.goal || bag.claimed.includes(a.id)) fail('Reward is not available');
    bag.claimed.push(a.id);
    coins(u, a.coins, a.name);
  }
  return me(u);
});
authed('post', '/api/ad-reward', (req, u) => {
  if (!db.settings.adsEnabled) fail('Rewarded ads are not available yet');
  if (u.ads.day !== today()) u.ads = { day: today(), count: 0 };
  if (u.ads.count >= AD_DAILY_LIMIT) fail('Daily ad limit reached');
  u.ads.count++;
  coins(u, REWARD.ad, 'Rewarded ad');
  return me(u);
});
authed('post', '/api/shop', (req, u) => {
  const s = Skins.list.find(x => x.id === req.body.id);
  if (!s) fail('Skin not found');
  if (!u.owned.includes(s.id)) {
    if (u.coins < s.price) fail(`You need ${s.price - u.coins} more coins`);
    u.owned.push(s.id);
    coins(u, -s.price, 'Skin: ' + s.name);
  }
  u.skin = s.id;
  return me(u);
});
authed('post', '/api/profile', (req, u) => {
  const { name, avatar, image } = req.body;
  if (name !== undefined) u.name = String(name).trim().slice(0, 20) || u.name;
  if (['a1', 'a2', 'a3', 'a4', 'a5'].includes(avatar)) u.avatar = avatar;
  if (image) u.avatar = saveImage(image, 'avatar');
  return me(u);
});
authed('get', '/api/leaderboard', (req, u) => {
  const key = req.query.type === 'weekly' ? x => (x.weekly.week === week() ? x.weekly.wins : 0) : x => x.stats.wins;
  return db.users.filter(x => !x.blocked && key(x) > 0 && !u.blockedIds.includes(x.id))
    .sort((a, b) => key(b) - key(a)).slice(0, 50)
    .map(x => ({ id: x.id, name: x.name, avatar: x.avatar, wins: key(x), level: level(x) }));
});

// friends, block, report, notifications
authed('get', '/api/friends', (req, u) => u.friends.map(user).filter(Boolean).map(publicUser));
authed('post', '/api/friends', (req, u) => {
  const f = db.users.find(x => x.friendCode === String(req.body.code || '').trim().toUpperCase());
  if (!f || f.id === u.id) fail('No player found with this code');
  if (f.blockedIds.includes(u.id) || u.blockedIds.includes(f.id)) fail('This player cannot be added');
  if (!u.friends.includes(f.id)) u.friends.push(f.id);
  if (!f.friends.includes(u.id)) note(f, `${u.name} added you. Add back with code ${u.friendCode}`);
  return { ok: true };
});
authed('post', '/api/block', (req, u) => {
  const other = user(req.body.id);
  if (!other || other.id === u.id) fail('Player not found');
  if (!u.blockedIds.includes(other.id)) u.blockedIds.push(other.id);
  u.friends = u.friends.filter(x => x !== other.id);
  return { ok: true };
});
authed('post', '/api/report', (req, u) => {
  limit(req, 5);
  const other = user(req.body.id);
  db.reports.push({ id: newId('R'), from: u.name, targetId: other?.id || '', target: other?.name || 'General problem',
    avatar: other?.avatar || '', text: String(req.body.text || '').slice(0, 500), at: Date.now() });
  if (db.reports.length > 500) db.reports.shift();
  return { ok: true };
});
authed('post', '/api/notes/read', (req, u) => { u.notes.forEach(n => { n.read = true; }); return me(u); });

authed('post', '/api/feedback', (req, u) => {
  limit(req, 5);
  const h = u.history.find(x => x.matchId === req.body.matchId);
  const stars = Number(req.body.stars);
  if (!h || h.stars || !(stars >= 1 && stars <= 5)) fail('Review is not available');
  h.stars = stars;
  const text = String(req.body.text || '').trim().slice(0, 300);
  db.reports.push({ id: newId('R'), from: u.name, targetId: '', target: `Match review ${stars}/5`, text, at: Date.now() });
  if (db.reports.length > 500) db.reports.shift();
  return me(u);
});

// matches
authed('post', '/api/match/quick', (req, u) => {
  if (busy(u.id)) fail('Finish or leave your current match first');
  const { mode, size } = req.body;
  const m = db.matches.find(x => x.status === 'open' && !x.code && !x.tournamentId && x.mode === mode && x.size === size &&
    !x.seats.some(s => user(s.id)?.blockedIds.includes(u.id) || u.blockedIds.includes(s.id)));
  const out = m || newMatch(u, { mode, size });
  if (m) join(m, u);
  broadcast(out);
  return view(out);
});
authed('post', '/api/match/room', (req, u) => {
  if (busy(u.id)) fail('Finish or leave your current match first');
  const m = newMatch(u, { mode: req.body.mode, size: req.body.size, isPrivate: true, rules: req.body.rules });
  return view(m);
});
authed('post', '/api/match/join', (req, u) => {
  limit(req, 20);
  const c = String(req.body.code || '').trim().toUpperCase();
  const m = db.matches.find(x => x.status === 'open' && c && x.code === c);
  join(m, u);
  broadcast(m);
  return view(m);
});
authed('post', '/api/match/invite', (req, u) => {
  limit(req, 10);
  const m = db.matches.find(x => x.status === 'open' && x.code && x.seats[0].id === u.id);
  const f = u.friends.includes(req.body.id) && user(req.body.id);
  if (!m || !f || f.blockedIds.includes(u.id)) fail('Create a private room first');
  note(f, `${u.name} invited you to room ${m.code}`, { room: m.code });
  return { ok: true };
});
function mine(req, u) {
  const m = db.matches.find(x => x.id === req.params.id && x.seats.some(s => s.id === u.id));
  if (!m) fail('Match not found', 404);
  return m;
}
authed('get', '/api/match/:id', (req, u) => view(mine(req, u)));
authed('post', '/api/match/:id/:action', (req, u) => {
  const m = mine(req, u), { action } = req.params, now = Date.now();
  if (action === 'leave') {
    if (m.status === 'open' && !m.tournamentId) {
      m.seats = m.seats.filter(s => s.id !== u.id);
      if (!m.seats.length) m.status = 'done';
    } else if (m.status === 'active') {
      Engine.leave(m.game, u.id, now);
      m.seats.find(s => s.id === u.id).left = true;
      if (m.game.over) settle(m);
    }
  } else if (action === 'emoji') {
    limit(req, 20);
    const list = ['👍', '😂', '😮', '😢', '🔥', '🎉', 'Good luck!', 'Well played!', 'Hurry up!'];
    if (!list.includes(req.body.text)) fail('Not allowed');
    m.seats.forEach(s => { if (!user(s.id)?.blockedIds.includes(u.id)) push(s.id, 'emoji', { from: u.name, text: req.body.text }); });
    return { ok: true };
  } else {
    if (m.status !== 'active') fail('Match is not active');
    if (action === 'roll') { if (!Engine.roll(m.game, u.id, crypto.randomInt(1, 7), now)) fail('It is not your turn'); }
    else if (action === 'move') { if (!Engine.move(m.game, u.id, Number(req.body.token), now)) fail('That token cannot move'); }
    else fail('Unknown action');
    if (m.game.over) settle(m);
  }
  broadcast(m);
  return view(m);
});

// tournaments
authed('get', '/api/tournaments', () => db.tournaments.slice(-15).reverse().map(t => ({
  id: t.id, name: t.name, size: t.size, status: t.status, round: t.round, players: t.players,
  names: t.players.map(id => user(id)?.name), winner: user(t.winner)?.name || null })));
authed('post', '/api/tournaments', (req, u) => {
  const size = Number(req.body.size);
  if (![4, 8].includes(size)) fail('Choose 4 or 8 players');
  if (db.tournaments.some(t => t.status !== 'done' && t.players.includes(u.id))) fail('You are already in a tournament');
  db.tournaments.push({ id: newId('T'), name: `${u.name}'s Cup`, size, status: 'open', round: 0, players: [u.id], matches: [] });
  return { ok: true };
});
authed('post', '/api/tournaments/:id/join', (req, u) => {
  const t = db.tournaments.find(x => x.id === req.params.id);
  if (!t || t.status !== 'open') fail('Tournament is closed');
  if (db.tournaments.some(x => x.status !== 'done' && x.players.includes(u.id))) fail('You are already in a tournament');
  t.players.push(u.id);
  if (t.players.length === t.size) { t.status = 'running'; pairUp(t, t.players); }
  return { ok: true };
});
authed('post', '/api/tournaments/:id/play', (req, u) => {
  const t = db.tournaments.find(x => x.id === req.params.id);
  const m = t && db.matches.find(x => x.tournamentId === t.id && x.status !== 'done' && x.seats.some(s => s.id === u.id));
  if (!m) fail('No match is waiting for you');
  if (m.status === 'open') {
    if (busy(u.id) && !db.matches.some(x => x === m)) fail('Finish your current match first');
    if (!m.ready.includes(u.id)) m.ready.push(u.id);
    if (m.ready.length === 2) start(m);
  }
  broadcast(m);
  return view(m);
});

// support chat
authed('get', '/api/chat', (req, u) => db.chats.filter(c => c.userId === u.id).slice(-100));
authed('post', '/api/chat', (req, u) => {
  limit(req, 20);
  const text = String(req.body.text || '').trim().slice(0, 1000);
  if (!text) fail('Write a message');
  db.chats.push({ id: newId('C'), userId: u.id, from: 'user', text, at: Date.now() });
  return { ok: true };
});

// ---------- admin ----------
const sessions = new Map();
open('post', '/api/admin/login', req => {
  limit(req, 6);
  if (req.body.username !== db.admin.username || !verify(req.body.password || '', db.admin.passwordHash)) fail('Invalid admin login', 401);
  const t = crypto.randomBytes(24).toString('hex');
  sessions.set(t, Date.now() + 864e5);
  return { token: t };
});
const admin = (method, url, fn) => app[method](url, wrap(req => {
  if (!(sessions.get(req.headers['x-admin-token']) > Date.now())) fail('Admin login required', 401);
  const out = fn(req);
  if (method !== 'get') save();
  return out;
}));
admin('get', '/api/admin/data', () => ({
  users: db.users.map(u => ({ id: u.id, name: u.name, phone: u.phone, coins: u.coins, blocked: !!u.blocked, avatar: u.avatar, stats: u.stats })),
  reports: db.reports.slice(-50).reverse(), resets: db.resets, chats: db.chats.slice(-300), settings: db.settings
}));
admin('post', '/api/admin/user/:id', req => {
  const u = user(req.params.id);
  if (!u) fail('User not found', 404);
  const amount = Math.trunc(Number(req.body.coins) || 0);
  if (amount) { if (u.coins + amount < 0) fail('Balance cannot go below zero'); coins(u, amount, 'Admin grant'); note(u, `Admin changed your coins by ${amount}`); }
  if (typeof req.body.blocked === 'boolean') u.blocked = req.body.blocked;
  if (req.body.removePhoto) u.avatar = 'a1';
  if (req.body.password) { if (req.body.password.length < 6) fail('Password needs at least 6 characters'); u.password = hash(req.body.password); db.resets = db.resets.filter(r => r.phone !== u.phone); }
  if (req.body.reply) { db.chats.push({ id: newId('C'), userId: u.id, from: 'admin', text: String(req.body.reply).slice(0, 1000), at: Date.now() }); note(u, 'Support replied to your message'); }
  return { ok: true };
});
admin('post', '/api/admin/report/:id/done', req => { db.reports = db.reports.filter(r => r.id !== req.params.id); return { ok: true }; });
admin('post', '/api/admin/settings', req => {
  const b = req.body, s = db.settings;
  s.notice = String(b.notice || '').slice(0, 500);
  s.telegramUrl = /^https:\/\//.test(b.telegramUrl) ? b.telegramUrl : '';
  s.adsEnabled = !!b.adsEnabled;
  if (b.splashImage) s.splashImage = saveImage(b.splashImage, 'splash');
  if (b.removeSplash) s.splashImage = '';
  if (b.season?.name) s.season = { name: String(b.season.name).slice(0, 40), goal: Math.max(1, b.season.goal | 0), coins: Math.max(0, b.season.coins | 0), ends: String(b.season.ends).slice(0, 10) };
  return { ok: true };
});
admin('post', '/api/admin/password', req => {
  if (String(req.body.password || '').length < 8) fail('Use at least 8 characters');
  db.admin.passwordHash = hash(req.body.password);
  sessions.clear();
  return { ok: true };
});
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
});

save();
app.listen(PORT, () => console.log(`LudoNova: http://localhost:${PORT}  |  Admin: http://localhost:${PORT}/admin`));
