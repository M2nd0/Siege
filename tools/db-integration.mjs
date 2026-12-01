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
const C = await mk('c');
const matchIds = [];
let tempSeason = null;
const todayUtc = new Date().toISOString().slice(0, 10);
// Challenge rows are normally random per user and day; pin them so the P10 XP asserts stay exact.
const pin = async (uid, day, ids) => {
  const r = await admin('/rest/v1/user_challenges', {
    method: 'POST',
    body: JSON.stringify(ids.map((challenge_id) => ({ user_id: uid, day, challenge_id }))),
  });
  assert.ok(r.status < 300, `pin challenges: ${r.status} ${await r.text()}`);
};
const challengesOf = async (uid, day) =>
  (
    await j(
      await admin(
        `/rest/v1/user_challenges?user_id=eq.${uid}&day=eq.${day}&select=*&order=challenge_id`,
      ),
    )
  ).body;
try {
  for (const u of [A, B])
    await pin(u.id, todayUtc, ['plant_charge', 'open_tunnel', 'waves_repelled']);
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
  // ============================================================ P11
  // --- P11-1: catalog seeded
  const cat = (await j(await admin('/rest/v1/cosmetics?select=id,kind,unlock'))).body;
  assert.ok(cat.length >= 71, `catalog has ${cat.length} items`);
  assert.equal(cat.filter((c) => c.unlock?.type === 'league').length, 6);
  assert.ok(cat.some((c) => c.id === 'army_color_crimson'));

  // --- P11-2: XP parts and levels (A: ranked win, 2 rounds won -> baseXp 120)
  assert.equal(r1.body.players[0].baseXp, 120);
  assert.equal(r1.body.players[0].challengeXp, 0);
  assert.equal(r3.body.players[0].baseXp, 60, 'bot matches give half XP');
  const tut = async (uid) =>
    j(
      await admin('/rest/v1/rpc/complete_tutorial', {
        method: 'POST',
        body: JSON.stringify({ uid }),
      }),
    );
  const t1 = await tut(C.id);
  assert.equal(t1.body.granted, true);
  assert.equal((await profile(C.id)).xp, 200);
  assert.equal((await tut(C.id)).body.granted, false, 'tutorial XP only once');
  assert.equal((await profile(C.id)).xp, 200);
  const tutUser = await j(
    await asUser(C.jwt, '/rest/v1/rpc/complete_tutorial', {
      method: 'POST',
      body: JSON.stringify({ uid: C.id }),
    }),
  );
  assert.ok(tutUser.status >= 400, 'complete_tutorial is service-role only');

  // level up -> level reward granted (level 2 = first item of the reward table)
  const lvlUp = randomUUID();
  matchIds.push(lvlUp);
  await pin(C.id, '2030-01-14', ['plant_charge', 'open_tunnel', 'waves_repelled']);
  const rl = await rec({
    matchId: lvlUp,
    mode: 'private',
    p0: C.id,
    p1: null,
    winner: 0,
    score: [2, 0],
    endedAt: '2030-01-14T12:00:00Z',
    rounds: [
      { round: 1, attacker: 0, winner: 0, coreDamage: 1, battleTicks: 10 },
      { round: 2, attacker: 1, winner: 0, coreDamage: 1, battleTicks: 10 },
    ],
  });
  assert.equal(rl.status, 200, JSON.stringify(rl.body));
  const cp = rl.body.players[0];
  assert.deepEqual([cp.baseXp, cp.levelBefore, cp.level], [120, 1, 1]);
  const cp2 = (
    await rec({
      matchId: matchIds[matchIds.push(randomUUID()) - 1],
      mode: 'private',
      p0: C.id,
      p1: null,
      winner: 0,
      score: [2, 0],
      endedAt: '2030-01-14T13:00:00Z',
      rounds: [
        { round: 1, attacker: 0, winner: 0, coreDamage: 1, battleTicks: 10 },
        { round: 2, attacker: 1, winner: 0, coreDamage: 1, battleTicks: 10 },
      ],
    })
  ).body.players[0];
  assert.equal((await profile(C.id)).xp, 200 + 240);
  assert.equal(cp2.level, 1);
  const cp3 = (
    await rec({
      matchId: matchIds[matchIds.push(randomUUID()) - 1],
      mode: 'private',
      p0: C.id,
      p1: null,
      winner: 0,
      score: [2, 0],
      endedAt: '2030-01-14T14:00:00Z',
      rounds: [
        { round: 1, attacker: 0, winner: 0, coreDamage: 1, battleTicks: 10 },
        { round: 2, attacker: 1, winner: 0, coreDamage: 1, battleTicks: 10 },
      ],
    })
  ).body.players[0];
  assert.deepEqual([cp3.levelBefore, cp3.level], [1, 2], '560 XP -> level 2');
  assert.deepEqual(cp3.unlocks, ['army_color_crimson']);
  const own = (await j(await asUser(C.jwt, '/rest/v1/unlocks?select=cosmetic_id'))).body.map(
    (u) => u.cosmetic_id,
  );
  assert.ok(own.includes('army_color_crimson'));
  assert.equal((await profile(C.id)).level, 2);

  // --- P11-5: equip an unlocked item persists; a locked one is refused by RLS
  const equip = await j(
    await asUser(C.jwt, '/rest/v1/equipped?on_conflict=user_id,slot', {
      method: 'POST',
      body: JSON.stringify({
        user_id: C.id,
        slot: 'army_color',
        cosmetic_id: 'army_color_crimson',
      }),
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    }),
  );
  assert.ok(equip.status < 300, `equip: ${equip.status} ${JSON.stringify(equip.body)}`);
  const eqRow = (
    await j(
      await asUser(
        C.jwt,
        `/rest/v1/equipped?user_id=eq.${C.id}&slot=eq.army_color&select=cosmetic_id`,
      ),
    )
  ).body;
  assert.equal(eqRow[0].cosmetic_id, 'army_color_crimson');
  const lockedEq = await j(
    await asUser(C.jwt, '/rest/v1/equipped?on_conflict=user_id,slot', {
      method: 'POST',
      body: JSON.stringify({ user_id: C.id, slot: 'banner', cosmetic_id: 'banner_lion' }),
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    }),
  );
  assert.ok(lockedEq.status >= 400, 'a locked cosmetic cannot be equipped');

  // --- P11-3: daily challenges. Same 3 for the same user and day; progress from match stats.
  const mine1 = await j(
    await asUser(A.jwt, '/rest/v1/rpc/my_daily_challenges', { method: 'POST', body: '{}' }),
  );
  assert.equal(mine1.status, 200, JSON.stringify(mine1.body));
  assert.equal(mine1.body.length, 3);
  const mine2 = await j(
    await asUser(A.jwt, '/rest/v1/rpc/my_daily_challenges', { method: 'POST', body: '{}' }),
  );
  assert.deepEqual(mine2.body, mine1.body, 'same challenges on every call');
  const anonCh = await j(
    await fetch(`${URL}/rest/v1/rpc/my_daily_challenges`, {
      method: 'POST',
      body: '{}',
      headers: { apikey: PUB, 'content-type': 'application/json' },
    }),
  );
  assert.ok(anonCh.status >= 400, 'anonymous cannot call my_daily_challenges');
  // fixed day, random assignment: two matches on the same day touch the same three rows
  const D1 = '2030-02-01';
  const mk1 = async (extra) => {
    const id = randomUUID();
    matchIds.push(id);
    return rec({
      matchId: id,
      mode: 'private',
      p0: B.id,
      p1: null,
      winner: 0,
      score: [2, 0],
      ...extra,
    });
  };
  const noStats = [{ round: 1, attacker: 0, winner: 0, coreDamage: 0, battleTicks: 10 }];
  const x1 = await mk1({ endedAt: `${D1}T10:00:00Z`, rounds: noStats });
  const x2 = await mk1({ endedAt: `${D1}T11:00:00Z`, rounds: noStats });
  const ids = (r) => r.body.players[0].challenges.map((c) => c.id);
  assert.equal(ids(x1).length, 3);
  assert.deepEqual(ids(x1), ids(x2), 'same 3 challenges for the same user and day');
  assert.deepEqual(
    (await challengesOf(B.id, D1)).map((c) => c.challenge_id),
    ids(x1),
  );
  // pinned day: progress and completion XP
  const D2 = '2030-02-02';
  await pin(B.id, D2, ['hero_kills', 'wall_destroyed', 'win_mage']);
  const rs = (o) => ({
    heroKills: 0,
    wallsDestroyed: 0,
    wavesRepelled: 0,
    chargesPlanted: 0,
    tunnelsOpened: 0,
    ...o,
  });
  const y1 = await mk1({
    endedAt: `${D2}T10:00:00Z`,
    heroPicks: ['archer', null],
    rounds: [
      {
        round: 1,
        attacker: 0,
        winner: 0,
        coreDamage: 0,
        battleTicks: 10,
        stats: [rs({ heroKills: 3, wallsDestroyed: 4 }), rs({})],
      },
    ],
  });
  const p1 = y1.body.players[0];
  assert.equal(p1.challengeXp, 0);
  assert.deepEqual(
    p1.challenges.map((c) => [c.id, c.progress, c.completed]),
    [
      ['hero_kills', 3, false],
      ['wall_destroyed', 4, false],
      ['win_mage', 0, false],
    ],
  );
  const xpBefore = (await profile(B.id)).xp;
  const y2 = await mk1({
    endedAt: `${D2}T11:00:00Z`,
    heroPicks: ['mage', null],
    rounds: [
      {
        round: 1,
        attacker: 0,
        winner: 0,
        coreDamage: 0,
        battleTicks: 10,
        stats: [rs({ heroKills: 2, wallsDestroyed: 1 }), rs({})],
      },
    ],
  });
  const p2 = y2.body.players[0];
  assert.deepEqual(
    p2.challenges.map((c) => [c.id, c.progress, c.completed]),
    [
      ['hero_kills', 5, true],
      ['wall_destroyed', 5, false],
      ['win_mage', 1, true],
    ],
  );
  assert.equal(p2.challengeXp, 200 + 250);
  assert.equal((await profile(B.id)).xp, xpBefore + p2.baseXp + 450);
  // a completed challenge pays once
  const y3 = await mk1({
    endedAt: `${D2}T12:00:00Z`,
    heroPicks: ['mage', null],
    rounds: [
      {
        round: 1,
        attacker: 0,
        winner: 0,
        coreDamage: 0,
        battleTicks: 10,
        stats: [rs({ heroKills: 9 }), rs({})],
      },
    ],
  });
  assert.equal(y3.body.players[0].challengeXp, 0);

  // --- P11-4: season rollover grants the league emblem of the old season's end
  const past = await j(
    await admin('/rest/v1/seasons', {
      method: 'POST',
      body: JSON.stringify({
        name: `test ${stamp}`,
        starts_at: '2020-01-01T00:00:00Z',
        ends_at: '2020-04-01T00:00:00Z',
      }),
      headers: { Prefer: 'return=representation' },
    }),
  );
  tempSeason = past.body[0].id;
  await admin(`/rest/v1/profiles?id=eq.${C.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ season_id: tempSeason, season_elo: 1350, season_games: 7 }),
  });
  const roll = randomUUID();
  matchIds.push(roll);
  const rr = await rec({
    matchId: roll,
    mode: 'private',
    p0: C.id,
    p1: null,
    winner: 1,
    score: [0, 2],
    endedAt: '2030-03-01T10:00:00Z',
    rounds: [{ round: 1, attacker: 0, winner: 1, coreDamage: 0, battleTicks: 10 }],
  });
  assert.equal(rr.status, 200, JSON.stringify(rr.body));
  assert.ok(
    rr.body.players[0].unlocks.includes('emblem_league_gold'),
    JSON.stringify(rr.body.players[0]),
  );
  const rew = (await j(await admin(`/rest/v1/season_rewards?user_id=eq.${C.id}&select=*`))).body;
  assert.deepEqual(
    rew.map((r) => [r.season_id, r.league]),
    [[tempSeason, 'gold']],
  );
  const cAfter = await profile(C.id);
  assert.deepEqual([cAfter.season_elo, cAfter.season_games], [1000, 0]);
  assert.notEqual(cAfter.season_id, tempSeason);
  // idempotent: the emblem is owned once, no second reward row
  const ownEmblems = (
    await j(
      await asUser(C.jwt, '/rest/v1/unlocks?cosmetic_id=eq.emblem_league_gold&select=cosmetic_id'),
    )
  ).body;
  assert.equal(ownEmblems.length, 1);

  console.log('db integration: all checks passed');
} finally {
  for (const id of matchIds) await admin(`/rest/v1/matches?id=eq.${id}`, { method: 'DELETE' });
  await admin(`/rest/v1/cosmetics?id=eq.test_${stamp}`, { method: 'DELETE' });
  for (const u of [A, B, C]) await admin(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' });
  if (tempSeason) await admin(`/rest/v1/seasons?id=eq.${tempSeason}`, { method: 'DELETE' });
}
