/**
 * Map workshop screen (docs/MAP_EDITOR_PLAN.md M4): browse published maps, play one against a bot,
 * like it, fork it into the local editor, or delete your own.
 */
import { useEffect, useState } from 'react';
import type { MapRecord, MapSort, MapSummary } from '@siege/shared';
import { createBotMatch, deleteMap, getMap, likeMap, listMaps } from '../net/api';
import { useAuth } from '../auth/supabase';
import { forkWorkshopMap } from '../editor/drafts';
import { Btn } from './Btn';
import '../ui/styles/workshop.css';

const SORTS: { id: MapSort; label: string }[] = [
  { id: 'new', label: 'New' },
  { id: 'popular', label: 'Most played' },
  { id: 'top', label: 'Top liked' },
];

export function Workshop({ onBack }: { onBack: () => void }) {
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const [sort, setSort] = useState<MapSort>('new');
  const [query, setQuery] = useState('');
  const [maps, setMaps] = useState<MapSummary[] | null>(null);
  const [selected, setSelected] = useState<MapRecord | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      listMaps(sort, query)
        .then((r) => live && setMaps(r.maps))
        .catch(() => {
          if (!live) return;
          setMaps([]);
          setNotice('Could not load the workshop.');
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [sort, query]);

  const pickSort = (s: MapSort) => {
    setMaps(null);
    setSort(s);
  };
  const typeQuery = (q: string) => {
    setMaps(null);
    setQuery(q);
  };

  const open = async (id: string) => {
    setNotice('');
    try {
      setSelected(await getMap(id));
    } catch {
      setNotice('That map is no longer available.');
    }
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setNotice(`Failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const play = (rec: MapRecord) =>
    run(async () => {
      const { matchId } = await createBotMatch('medium', { kind: 'workshop', id: rec.id });
      window.location.href = `/?match=${matchId}`;
    });

  const like = (rec: MapRecord) =>
    run(async () => {
      if (!me) throw new Error('log in to like maps');
      const r = await likeMap(rec.id);
      setSelected({ ...rec, likes: r.likes });
    });

  const fork = (rec: MapRecord) => {
    const id = forkWorkshopMap(rec.document);
    window.location.href = `/editor?draft=${encodeURIComponent(id)}`;
  };

  const remove = (rec: MapRecord) => {
    if (!window.confirm(`Delete "${rec.title}" from the workshop?`)) return;
    void run(async () => {
      await deleteMap(rec.id);
      setSelected(null);
      setMaps((list) => list?.filter((m) => m.id !== rec.id) ?? null);
    });
  };

  return (
    <div className="menu-card workshop-root" data-testid="workshop">
      <div className="ui-row">
        {SORTS.map((s) => (
          <Btn key={s.id} active={sort === s.id} onClick={() => pickSort(s.id)}>
            {s.label}
          </Btn>
        ))}
        <input
          className="workshop-search"
          aria-label="Search maps"
          placeholder="Search"
          value={query}
          onChange={(e) => typeQuery(e.target.value)}
        />
        <Btn onClick={onBack}>Back</Btn>
      </div>

      <div className="workshop-body">
        <div className="workshop-list">
          {maps === null && <div className="ui-muted">Loading…</div>}
          {maps?.length === 0 && (
            <div className="ui-muted">No maps yet. Publish one from the editor.</div>
          )}
          {maps?.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`workshop-item${selected?.id === m.id ? ' active' : ''}`}
              onClick={() => void open(m.id)}
            >
              <span className="workshop-item-title">{m.title}</span>
              <span className="ui-muted">
                {m.ownerId === me ? 'yours · ' : ''}
                {m.plays} plays · {m.likes} likes
              </span>
            </button>
          ))}
        </div>

        <div className="workshop-detail ui-panel">
          {!selected && <div className="ui-muted">Pick a map to see its details.</div>}
          {selected && (
            <>
              <div className="ui-label">{selected.title}</div>
              <div className="ui-muted">
                {selected.plays} plays · {selected.likes} likes · version {selected.version}
              </div>
              {selected.description && <p className="workshop-desc">{selected.description}</p>}
              <div className="ui-row">
                <Btn className="primary" disabled={busy} onClick={() => void play(selected)}>
                  Play vs bot
                </Btn>
                <Btn disabled={busy || !me} onClick={() => void like(selected)}>
                  Like
                </Btn>
                <Btn disabled={busy} onClick={() => fork(selected)}>
                  Fork in editor
                </Btn>
                {selected.ownerId === me && (
                  <Btn className="danger" disabled={busy} onClick={() => remove(selected)}>
                    Delete
                  </Btn>
                )}
              </div>
              {!me && <div className="ui-muted">Log in to like or publish maps.</div>}
            </>
          )}
          {notice && <div className="ui-err">{notice}</div>}
        </div>
      </div>
    </div>
  );
}
