import {
  makeRoomCode,
  normalizeRoomCode,
  type BotMatchRequest,
  type CreateRoomRequest,
  type RematchRequest,
  type RoomStatus,
  rematchCode,
  BOT_LEVELS,
  parseMapRef,
  type MapRef,
} from '@siege/shared';
import type { MatchConfigStored } from './matchDO';
import type { Env } from './env';
import { authenticate } from './auth';
import { completeTutorial } from './db';
import { handleMaps, resolveMapRef, type ResolvedMap } from './maps';

export { MatchDO } from './matchDO';
export { MatchmakerDO } from './matchmakerDO';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

const randInt = (n: number): number => {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0]! % n;
};

async function body<T>(request: Request): Promise<Partial<T>> {
  try {
    return (await request.json()) as Partial<T>;
  } catch {
    return {};
  }
}

type InitBody = Omit<MatchConfigStored, 'createdAt' | 'state'>;

async function initMatch(env: Env, name: string, cfg: InitBody): Promise<boolean> {
  const stub = env.MATCH.get(env.MATCH.idFromName(name));
  const res = await stub.fetch('https://match/init', {
    method: 'POST',
    body: JSON.stringify(cfg),
  });
  return res.ok;
}

async function createRoom(request: Request, env: Env): Promise<Response> {
  const b = await body<CreateRoomRequest>(request);
  const choice = b.firstAttacker ?? 'random';
  if (choice !== 'creator' && choice !== 'joiner' && choice !== 'random') {
    return json({ error: 'BAD_REQUEST' }, 400);
  }
  // The creator is always player 0.
  const firstAttacker = choice === 'creator' ? 0 : choice === 'joiner' ? 1 : undefined;
  const map = await mapFor(b.mapRef, env);
  if (map === 'BAD') return json({ error: 'BAD_REQUEST' }, 400);
  if (map === 'MISSING') return json({ error: 'MAP_NOT_FOUND' }, 404);
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = makeRoomCode(randInt);
    const ok = await initMatch(env, code, {
      kind: 'room',
      code,
      seed: randInt(2 ** 31),
      firstAttacker,
      ...mapFields(map),
    });
    if (ok) return json({ code });
  }
  return json({ error: 'BUSY' }, 503);
}

/** `POST /api/tutorial-done` with `Authorization: Bearer <jwt>`: +200 XP once (§10.3, §12.4). */
async function tutorialDone(request: Request, env: Env): Promise<Response> {
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null;
  const who = await authenticate(token, env);
  if (!who) return json({ error: 'AUTH' }, 401);
  if (!who.userId) return json({ granted: false, reason: 'guest' });
  try {
    return json(await completeTutorial(env, who.userId));
  } catch (err) {
    console.error('tutorial-done failed', err);
    return json({ error: 'UNAVAILABLE' }, 503);
  }
}

/**
 * `POST /api/rematch {from}` (TECH_PLAN §11.1): both players of a finished private match call
 * it and receive the same new room, created once with the old first-attacker setting.
 */
async function rematch(request: Request, env: Env): Promise<Response> {
  const b = await body<RematchRequest>(request);
  const from = normalizeRoomCode(String(b.from ?? ''));
  if (!from) return json({ error: 'BAD_REQUEST' }, 400);
  const old = await env.MATCH.get(env.MATCH.idFromName(from)).fetch('https://match/status');
  if (!old.ok) return json({ error: 'NOT_FOUND' }, 404);
  const prev = (await old.json()) as RoomStatus;
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rematch:${from}`)),
  );
  const code = rematchCode(hash);
  // 409 (already created by the other player) is fine: the code is the same.
  await initMatch(env, code, {
    kind: 'room',
    code,
    seed: randInt(2 ** 31),
    firstAttacker: prev.firstAttacker,
  });
  return json({ code });
}

async function createBotMatch(request: Request, env: Env): Promise<Response> {
  const b = await body<BotMatchRequest>(request);
  const difficulty = b.difficulty ?? 'medium';
  if (!BOT_LEVELS.includes(difficulty)) return json({ error: 'BAD_REQUEST' }, 400);
  const map = await mapFor(b.mapRef, env);
  if (map === 'BAD') return json({ error: 'BAD_REQUEST' }, 400);
  if (map === 'MISSING') return json({ error: 'MAP_NOT_FOUND' }, 404);
  const matchId = crypto.randomUUID();
  const ok = await initMatch(env, matchId, {
    kind: 'bot',
    code: matchId,
    seed: randInt(2 ** 31),
    difficulty,
    tutorial: b.tutorial === true,
    ...mapFields(map),
  });
  return ok ? json({ matchId }) : json({ error: 'BUSY' }, 503);
}

/**
 * Resolves an optional `mapRef` of a request: 'BAD' for a malformed one, 'MISSING' for a workshop
 * map that cannot be played, otherwise the map (undefined = official default).
 */
async function mapFor(
  raw: unknown,
  env: Env,
): Promise<ResolvedMap | undefined | 'BAD' | 'MISSING'> {
  if (raw === undefined) return undefined;
  const ref: MapRef | null = parseMapRef(raw);
  if (!ref) return 'BAD';
  const map = await resolveMapRef(env, ref);
  return map ?? 'MISSING';
}

function mapFields(map: ResolvedMap | undefined | 'BAD' | 'MISSING') {
  if (!map || typeof map === 'string') return {};
  return { mapId: map.mapId, mapDoc: map.mapDoc, mapVersion: map.mapVersion };
}

/** Room codes are case-insensitive; match ids (uuids) are used as given. */
function matchName(id: string): string | null {
  const code = normalizeRoomCode(id);
  if (code) return code;
  return /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/health') return json({ ok: true, build: env.BUILD });

    if (path === '/api/room' && request.method === 'POST') return createRoom(request, env);
    if (path === '/api/rematch' && request.method === 'POST') return rematch(request, env);
    if (path.startsWith('/api/maps')) {
      const res = await handleMaps(request, env, url);
      if (res) return res;
    }
    if (path === '/api/bot-match' && request.method === 'POST') return createBotMatch(request, env);

    if (path === '/api/tutorial-done' && request.method === 'POST')
      return tutorialDone(request, env);

    const room = /^\/api\/room\/([^/]+)$/.exec(path);
    if (room && request.method === 'GET') {
      const code = matchName(decodeURIComponent(room[1]!));
      if (!code) return json({ error: 'NOT_FOUND' }, 404);
      return env.MATCH.get(env.MATCH.idFromName(code)).fetch('https://match/status');
    }

    const ws = /^\/ws\/match\/([^/]+)$/.exec(path);
    if (ws) {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'UPGRADE_REQUIRED' }, 426);
      }
      const name = matchName(decodeURIComponent(ws[1]!));
      if (!name) return json({ error: 'NOT_FOUND' }, 404);
      return env.MATCH.get(env.MATCH.idFromName(name)).fetch(request);
    }

    if (path === '/ws/mm') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'UPGRADE_REQUIRED' }, 426);
      }
      return env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global')).fetch(request);
    }
    if (path.startsWith('/api/') || path.startsWith('/ws/'))
      return json({ error: 'NOT_FOUND' }, 404);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
