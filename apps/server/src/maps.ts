/**
 * Map workshop API (docs/MAP_EDITOR_PLAN.md M3, D5–D7). Every write is validated here with the
 * shared validator; the client's check is only a convenience. Writes use the service role.
 */
import {
  MAP_DOC_FORMAT,
  MAP_LIMITS,
  MAP_SORTS,
  OFFICIAL_MAP_ID,
  isWorkshopId,
  validateMapDocument,
  type LikeMapResponse,
  type MapDocument,
  type MapListResponse,
  type MapRecord,
  type MapRef,
  type MapSort,
  type MapSummary,
  type PublishMapResponse,
} from '@siege/shared';
import { authenticate } from './auth';
import type { Env } from './env';

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** Service-role REST call to Supabase (never sent to a client). */
async function sb(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      'content-type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

const SUMMARY_COLUMNS = 'id,title,description,owner_id,plays,likes,version,created_at,updated_at';

interface MapRow {
  id: string;
  title: string;
  description: string;
  owner_id: string;
  document: MapDocument;
  version: number;
  status: string;
  plays: number;
  likes: number;
  created_at: string;
  updated_at: string;
}

const summaryOf = (r: MapRow): MapSummary => ({
  id: r.id,
  title: r.title,
  description: r.description,
  ownerId: r.owner_id,
  plays: r.plays,
  likes: r.likes,
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** The document as the client sees it: its registry id is the map row id. */
const documentOf = (r: MapRow): MapDocument => ({
  ...r.document,
  meta: { ...r.document.meta, id: r.id, title: r.title, description: r.description },
});

async function fetchRow(env: Env, id: string, columns = '*'): Promise<MapRow | null> {
  const res = await sb(env, `maps?id=eq.${id}&status=eq.published&select=${columns}`);
  if (!res.ok) throw new Error(`maps select HTTP ${res.status}`);
  const rows = (await res.json()) as MapRow[];
  return rows[0] ?? null;
}

async function ownedRow(env: Env, id: string): Promise<MapRow | null> {
  const res = await sb(env, `maps?id=eq.${id}&status=neq.deleted&select=*`);
  if (!res.ok) throw new Error(`maps select HTTP ${res.status}`);
  return ((await res.json()) as MapRow[])[0] ?? null;
}

/** Bearer token of the request, verified; null for no or invalid login. */
async function userOf(request: Request, env: Env): Promise<string | null> {
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null;
  const who = await authenticate(token, env);
  return who?.userId ?? null;
}

function validDocument(raw: unknown): { doc: MapDocument } | { errors: string[] } {
  const v = validateMapDocument(raw);
  if (v.errors.length > 0) return { errors: v.errors };
  return { doc: raw as MapDocument };
}

/** `GET /api/maps?sort=new|popular|top&q=text` */
async function listMaps(url: URL, env: Env): Promise<Response> {
  const sortRaw = url.searchParams.get('sort') ?? 'new';
  const sort: MapSort = (MAP_SORTS as readonly string[]).includes(sortRaw)
    ? (sortRaw as MapSort)
    : 'new';
  const order =
    sort === 'popular' ? 'plays.desc' : sort === 'top' ? 'likes.desc' : 'created_at.desc';
  const q = (url.searchParams.get('q') ?? '')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim()
    .slice(0, MAP_LIMITS.maxTitleLength);
  const filter = q ? `&title=ilike.*${encodeURIComponent(q)}*` : '';
  const res = await sb(
    env,
    `maps?status=eq.published&select=${SUMMARY_COLUMNS}&order=${order}&limit=${MAP_LIMITS.listPageSize}${filter}`,
  );
  if (!res.ok) return json({ error: 'UPSTREAM' }, 502);
  const rows = (await res.json()) as MapRow[];
  const out: MapListResponse = { maps: rows.map(summaryOf) };
  return json(out);
}

async function getMap(id: string, env: Env): Promise<Response> {
  const row = await fetchRow(env, id);
  if (!row) return json({ error: 'NOT_FOUND' }, 404);
  const rec: MapRecord = { ...summaryOf(row), document: documentOf(row) };
  return json(rec);
}

async function createMap(request: Request, env: Env): Promise<Response> {
  const uid = await userOf(request, env);
  if (!uid) return json({ error: 'AUTH' }, 401);
  const b = (await request.json().catch(() => ({}))) as { document?: unknown };
  const checked = validDocument(b.document);
  if ('errors' in checked) return json({ error: 'INVALID', errors: checked.errors }, 400);
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const recent = await sb(env, `maps?owner_id=eq.${uid}&created_at=gte.${since}&select=id`);
  if (!recent.ok) return json({ error: 'UPSTREAM' }, 502);
  if (((await recent.json()) as unknown[]).length >= MAP_LIMITS.publishesPerDay) {
    return json({ error: 'RATE_LIMIT' }, 429);
  }
  const d = checked.doc;
  const res = await sb(env, 'maps', {
    method: 'POST',
    headers: { prefer: 'return=representation' },
    body: JSON.stringify({
      owner_id: uid,
      title: d.meta.title,
      description: d.meta.description ?? '',
      document: { ...d, meta: { ...d.meta, id: '' } },
    }),
  });
  if (!res.ok) return json({ error: 'UPSTREAM' }, 502);
  const row = ((await res.json()) as MapRow[])[0]!;
  const out: PublishMapResponse = { id: row.id, version: row.version };
  return json(out, 201);
}

async function updateMap(id: string, request: Request, env: Env): Promise<Response> {
  const uid = await userOf(request, env);
  if (!uid) return json({ error: 'AUTH' }, 401);
  const row = await ownedRow(env, id);
  if (!row) return json({ error: 'NOT_FOUND' }, 404);
  if (row.owner_id !== uid) return json({ error: 'FORBIDDEN' }, 403);
  const b = (await request.json().catch(() => ({}))) as { document?: unknown };
  const checked = validDocument(b.document);
  if ('errors' in checked) return json({ error: 'INVALID', errors: checked.errors }, 400);
  const d = checked.doc;
  const res = await sb(env, `maps?id=eq.${id}`, {
    method: 'PATCH',
    headers: { prefer: 'return=representation' },
    body: JSON.stringify({
      title: d.meta.title,
      description: d.meta.description ?? '',
      document: { ...d, meta: { ...d.meta, id: '' } },
      version: row.version + 1,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) return json({ error: 'UPSTREAM' }, 502);
  const out: PublishMapResponse = { id, version: row.version + 1 };
  return json(out);
}

async function deleteMap(id: string, request: Request, env: Env): Promise<Response> {
  const uid = await userOf(request, env);
  if (!uid) return json({ error: 'AUTH' }, 401);
  const row = await ownedRow(env, id);
  if (!row) return json({ error: 'NOT_FOUND' }, 404);
  if (row.owner_id !== uid) return json({ error: 'FORBIDDEN' }, 403);
  const res = await sb(env, `maps?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'deleted' }),
  });
  return res.ok ? json({ ok: true }) : json({ error: 'UPSTREAM' }, 502);
}

async function likeMap(id: string, request: Request, env: Env): Promise<Response> {
  const uid = await userOf(request, env);
  if (!uid) return json({ error: 'AUTH' }, 401);
  const res = await sb(env, 'rpc/map_like_toggle', {
    method: 'POST',
    body: JSON.stringify({ p_map: id, p_user: uid }),
  });
  if (!res.ok) return json({ error: 'NOT_FOUND' }, 404);
  const out = (await res.json()) as LikeMapResponse;
  return json(out);
}

/** `/api/maps…` routes. Returns null when the path is not a workshop route. */
export async function handleMaps(request: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (path === '/api/maps') {
    if (request.method === 'GET') return listMaps(url, env);
    if (request.method === 'POST') return createMap(request, env);
    return null;
  }
  const m = /^\/api\/maps\/([^/]+)(\/like)?$/.exec(path);
  if (!m) return null;
  const id = decodeURIComponent(m[1]!);
  if (!isWorkshopId(id)) return json({ error: 'NOT_FOUND' }, 404);
  if (m[2]) return request.method === 'POST' ? likeMap(id, request, env) : null;
  if (request.method === 'GET') return getMap(id, env);
  if (request.method === 'PUT') return updateMap(id, request, env);
  if (request.method === 'DELETE') return deleteMap(id, request, env);
  return null;
}

export interface ResolvedMap {
  mapId: string;
  mapDoc?: MapDocument;
  mapVersion?: number;
}

/**
 * Turns a map reference into what a match needs: the id and, for workshop maps, the document.
 * Counts one play. Null if the map is unknown, hidden, deleted or no longer valid.
 */
export async function resolveMapRef(env: Env, ref: MapRef): Promise<ResolvedMap | null> {
  if (ref.kind === 'official') return { mapId: OFFICIAL_MAP_ID };
  const row = await fetchRow(env, ref.id);
  if (!row) return null;
  const doc = documentOf(row);
  if (doc.format !== MAP_DOC_FORMAT || validateMapDocument(doc).errors.length > 0) return null;
  void sb(env, 'rpc/map_play', { method: 'POST', body: JSON.stringify({ p_map: row.id }) });
  return { mapId: row.id, mapDoc: doc, mapVersion: row.version };
}
