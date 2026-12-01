#!/usr/bin/env node
// P10 integration test against the live Supabase project: RLS, record_match (ELO, stats, private,
// idempotency). Creates two throw-away users and removes them at the end.
// Needs SUPABASE_SERVICE_ROLE_KEY (sb_secret_…). Run: `pnpm db:test`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const URL = process.env.SUPABASE_URL ?? 'https://figzgsknjaygzcpaudzd.supabase.co';
const PUB =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_6qyb_LwO7tRFI-AYrZiMYw_6Of7cllM';
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SECRET) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');

const j = async (res) => ({ status: res.status, body: await res.json().catch(() => null) });
const admin = (path, init = {}) =>
  fetch(`${URL}${path}`, {
    ...init,
    headers: { apikey: SECRET, 'content-type': 'application/json', ...init.headers },
  });
const asUser = (jwt, path, init = {}) =>
  fetch(`${URL}${path}`, {
    ...init,
    headers: {
      apikey: PUB,
      authorization: `Bearer ${jwt}`,
      'content-type': 'application/json',
      Prefer: 'return=representation',
      ...init.headers,
    },
  });

const stamp = Date.now();
const mk = async (n) => {
  const email = `p10test+${stamp}${n}@example.com`;
  const password = `pw-${randomUUID()}`;
  const c = await j(
    await admin('/auth/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email, password, email_confirm: true }),
    }),
  );
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const t = await j(
    await fetch(`${URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: PUB, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
  );
  assert.equal(t.status, 200, JSON.stringify(t.body));
  return { id: c.body.id, jwt: t.body.access_token };
};
const profile = async (id) =>
  (await j(await admin(`/rest/v1/profiles?id=eq.${id}&select=*`))).body[0];
const stats = async (id) =>
  (await j(await admin(`/rest/v1/player_stats?user_id=eq.${id}&select=*`))).body[0];
const rec = async (payload) =>
  j(
    await admin('/rest/v1/rpc/record_match', { method: 'POST', body: JSON.stringify({ payload }) }),
  );

const A = await mk('a');
const B = await mk('b');
const matchIds = [];
try {
  // --- profile trigger
  const pa = await profile(A.id);
  assert.match(pa.nickname, /^player_\d{6}$/);
  assert.equal(pa.elo, 1000);
  const unlocks = (await j(await admin(`/rest/v1/unlocks?user_id=eq.${A.id}&select=cosmetic_id`)))
    .body;
  assert.ok(unlocks.length >= 11, 'default unlocks');

  // --- RLS
  const other = await j(
    await asUser(A.jwt, `/rest/v1/profiles?id=eq.${B.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nickname: 'hacked_name' }),
    }),
  );
  assert.deepEqual(other.body, [], "A cannot change B's nickname");
  const elo = await j(
    await asUser(A.jwt, `/rest/v1/profiles?id=eq.${A.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ elo: 3000 }),
    }),
  );
  assert.ok(elo.status >= 400, `own elo update must fail, got ${elo.status}`);
  assert.equal((await profile(A.id)).elo, 1000);
  const xp = await j(
    await asUser(A.jwt, `/rest/v1/profiles?id=eq.${A.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ xp: 99999 }),
    }),
  );
  assert.ok(xp.status >= 400, 'own xp update must fail');
  const stat = await j(
    await asUser(A.jwt, `/rest/v1/player_stats?user_id=eq.${A.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ match_wins: 99 }),
    }),
  );
  assert.ok(stat.status >= 400, 'stats are read-only');
  const rpc = await j(
    await asUser(A.jwt, '/rest/v1/rpc/record_match', {
      method: 'POST',
      body: JSON.stringify({ payload: {} }),
    }),
  );
  assert.ok(rpc.status >= 400, 'record_match is service-role only');
  const eq = await j(
    await asUser(A.jwt, `/rest/v1/equipped`, {
      method: 'POST',
      body: JSON.stringify({ user_id: A.id, slot: 'title', cosmetic_id: 'skin_knight_default' }),
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    }),
  );
  // an item that is unlocked but of another slot is allowed by RLS (slot check is P11); a locked one is not:
  await admin('/rest/v1/cosmetics', {
    method: 'POST',
    body: JSON.stringify({ id: `test_${stamp}`, kind: 'title', name: 't', rarity: 'rare' }),
  });
  const locked = await j(
    await asUser(A.jwt, `/rest/v1/equipped`, {
      method: 'POST',
      body: JSON.stringify({ user_id: A.id, slot: 'title', cosmetic_id: `test_${stamp}` }),
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    }),
  );
  assert.ok(
    locked.status >= 400,
    `equipping a locked cosmetic must fail (got ${locked.status}, first insert ${eq.status})`,
  );
  const bad = await j(
    await asUser(A.jwt, `/rest/v1/profiles?id=eq.${A.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nickname: 'ab' }),
    }),
  );
  assert.ok(bad.status >= 400, 'DB-side nickname rule');
  const nick = `Tester_${String(stamp).slice(-6)}`;
  const ok = await j(
    await asUser(A.jwt, `/rest/v1/profiles?id=eq.${A.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nickname: nick }),
    }),
  );
  assert.equal(ok.body[0].nickname, nick);
  const dup = await j(
    await asUser(B.jwt, `/rest/v1/profiles?id=eq.${B.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nickname: nick }),
    }),
  );
  assert.equal(dup.status, 409, 'nickname must be unique');

  // --- record_match: ranked (A wins 2:1; round 1 A attacks)
  const rounds = [
    { round: 1, attacker: 0, winner: 0, coreDamage: 1000, battleTicks: 600 },
    { round: 2, attacker: 1, winner: 1, coreDamage: 500, battleTicks: 400 },
    { round: 3, attacker: 0, winner: 0, coreDamage: 1000, battleTicks: 300 },
  ];
  const m1 = randomUUID();
  matchIds.push(m1);
  const r1 = await rec({
    matchId: m1,
    mode: 'ranked',
    p0: A.id,
    p1: B.id,
    winner: 0,
    score: [2, 1],
    heroPicks: ['knight', 'mage'],
    rounds,
  });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.deepEqual(
    r1.body.players.map((p) => [p.eloBefore, p.eloAfter]),
    [
      [1000, 1016],
      [1000, 984],
    ],
  );
  const [a1, b1] = [await profile(A.id), await profile(B.id)];
  assert.deepEqual([a1.elo, a1.season_elo, a1.ranked_games, a1.season_games], [1016, 1016, 1, 1]);
  assert.deepEqual([b1.elo, b1.season_elo], [984, 984]);
  assert.equal(a1.xp, 100 + 20); // win + 2 rounds
  assert.equal(b1.xp, 50 + 10);
  const sa = await stats(A.id);
  assert.deepEqual(
    [
      sa.att_round_wins,
      sa.att_round_losses,
      sa.def_round_wins,
      sa.def_round_losses,
      sa.match_wins,
      sa.match_losses,
    ],
    [2, 0, 0, 1, 1, 0],
  );
  assert.equal(sa.total_core_damage, 2000);
  assert.equal(sa.fastest_core_kill_ms, 300 * 50);
  assert.equal(sa.hero_picks.knight, 1);
  const sb = await stats(B.id);
  assert.equal(sb.fastest_core_kill_ms, 400 * 50);
  assert.equal(sb.longest_defense_ms, null);
  // idempotent
  const again = await rec({
    matchId: m1,
    mode: 'ranked',
    p0: A.id,
    p1: B.id,
    winner: 0,
    score: [2, 1],
    rounds,
  });
  assert.equal(again.body.duplicate, true);
  assert.equal((await profile(A.id)).elo, 1016);

  // --- private: no ELO change, XP at the normal rate
  const m2 = randomUUID();
  matchIds.push(m2);
  await rec({
    matchId: m2,
    mode: 'private',
    p0: A.id,
    p1: B.id,
    winner: 1,
    score: [0, 2],
    rounds: [
      { round: 1, attacker: 0, winner: 1, coreDamage: 0, battleTicks: 100 },
      { round: 2, attacker: 1, winner: 1, coreDamage: 0, battleTicks: 100 },
    ],
  });
  const [a2, b2] = [await profile(A.id), await profile(B.id)];
  assert.deepEqual([a2.elo, b2.elo, a2.ranked_games], [1016, 984, 1]);
  assert.equal(a2.xp, 120 + 50);
  assert.equal(b2.xp, 60 + 100 + 20);

  // --- bot: XP × 0.5, one user
  const m3 = randomUUID();
  matchIds.push(m3);
  const r3 = await rec({
    matchId: m3,
    mode: 'bot',
    botDifficulty: 'easy',
    p0: A.id,
    p1: null,
    winner: 0,
    score: [2, 0],
    rounds: [
      { round: 1, attacker: 0, winner: 0, coreDamage: 0, battleTicks: 100 },
      { round: 2, attacker: 1, winner: 0, coreDamage: 0, battleTicks: 100 },
    ],
  });
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  assert.equal((await profile(A.id)).xp, 170 + 60); // floor((100+20)*0.5)
  assert.equal((await profile(A.id)).elo, 1016);

  // --- ranked needs two users
  const m4 = randomUUID();
  const r4 = await rec({
    matchId: m4,
    mode: 'ranked',
    p0: A.id,
    p1: null,
    winner: 0,
    score: [2, 0],
    rounds: [],
  });
  assert.ok(r4.status >= 400);

  // --- views readable by a logged-in user; own row is findable
  const lb = await j(await asUser(A.jwt, '/rest/v1/leaderboard_all?select=*'));
  assert.equal(lb.status, 200);
  const pp = await j(await asUser(A.jwt, `/rest/v1/public_profiles?id=eq.${A.id}&select=*`));
  assert.equal(pp.body[0].league, 'bronze');
  const anon = await j(
    await fetch(`${URL}/rest/v1/profiles?select=id`, { headers: { apikey: PUB } }),
  );
  assert.ok(anon.status >= 400 || anon.body.length === 0, 'anonymous cannot read profiles');
  console.log('db integration: all checks passed');
} finally {
  for (const id of matchIds) await admin(`/rest/v1/matches?id=eq.${id}`, { method: 'DELETE' });
  await admin(`/rest/v1/cosmetics?id=eq.test_${stamp}`, { method: 'DELETE' });
  for (const u of [A, B]) await admin(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' });
}
