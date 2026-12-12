/**
 * Map editor screen (MAP_EDITOR_PLAN M2, route `/editor`). Local only: drafts live in the browser,
 * playtest opens the game with `?draft=<id>`. The map preview is a 2D top-down canvas.
 */
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  MAP_LIMITS,
  buildMapDocument,
  clearPaint,
  migrateMapDocument,
  paintTerrain,
  cellsInBrush,
  serializeMapDocument,
  sculptHeights,
  validateMapDocument,
  type MapDocument,
  type Vec2,
} from '@siege/shared';
import { EditorCanvas, type CanvasTool } from './EditorCanvas';
import { useAuth } from '../auth/supabase';
import { publishMap } from '../net/api';
import { deleteDraft, forkOfficial, listDrafts, loadDraft, newDraftId, saveDraft } from './drafts';

interface History {
  past: MapDocument[];
  present: MapDocument;
  future: MapDocument[];
}

const HISTORY_LIMIT = 100;
const TOOLS: { id: CanvasTool; label: string; hint: string }[] = [
  { id: 'moat', label: 'Moat', hint: 'Paint moat cells (not buildable, slows and drowns units).' },
  { id: 'forest', label: 'Forest', hint: 'Paint forest cells (passable, slows units).' },
  { id: 'bridge', label: 'Bridge', hint: 'Paint bridge cells over the moat.' },
  { id: 'ground', label: 'Ground', hint: 'Clear terrain bits back to plain ground.' },
  { id: 'raise', label: 'Raise', hint: 'Raise the terrain under the brush.' },
  { id: 'lower', label: 'Lower', hint: 'Lower the terrain under the brush.' },
  { id: 'view', label: 'View', hint: 'Look only; no painting.' },
];

/** Returns a copy of `obj` with `value` set at `path`. */
function setIn<T>(obj: T, path: readonly string[], value: unknown): T {
  if (path.length === 0) return value as T;
  const [k, ...rest] = path as [string, ...string[]];
  const base = obj as unknown as Record<string, unknown>;
  const copy: Record<string, unknown> = { ...base };
  copy[k] = setIn(base[k], rest, value);
  return copy as T;
}

function parsePoints(text: string): Vec2[] | null {
  const parts = text
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const out: Vec2[] = [];
  for (const part of parts) {
    const [xs, zs] = part.split(',').map((s) => Number(s.trim()));
    if (xs === undefined || zs === undefined || !Number.isFinite(xs) || !Number.isFinite(zs))
      return null;
    out.push({ x: xs, z: zs });
  }
  return out;
}

const formatPoints = (pts: readonly Vec2[] | undefined): string =>
  (pts ?? []).map((p) => `${p.x},${p.z}`).join('; ');

function initialHistory(): History {
  const fromUrl = new URLSearchParams(window.location.search).get('draft');
  const first =
    (fromUrl ? loadDraft(fromUrl) : null) ??
    listDrafts()[0] ??
    forkOfficial(newDraftId(), 'New map');
  return { past: [], present: first, future: [] };
}

export default function EditorView() {
  const [hist, setHist] = useState<History>(initialHistory);
  const [tool, setTool] = useState<CanvasTool>('moat');
  const [drafts, setDrafts] = useState<MapDocument[]>(() => listDrafts());
  const [notice, setNotice] = useState<string | null>(null);
  const { session } = useAuth();
  const doc = hist.present;
  const hasPaint = doc.paint !== undefined;

  const deferred = useDeferredValue(doc);
  const built = useMemo(() => {
    try {
      return buildMapDocument(deferred);
    } catch {
      return null;
    }
  }, [deferred]);
  const validation = useMemo(() => validateMapDocument(deferred), [deferred]);

  // Autosave (MAP_EDITOR_PLAN D10): 2 s after the last change.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const ok = saveDraft(doc);
      setDrafts(listDrafts());
      if (!ok) setNotice('Browser storage is full: the draft was not saved.');
    }, 2000);
    return () => window.clearTimeout(t);
  }, [doc]);

  /** Applies an edit. `record` false keeps the stroke in the current undo step. */
  const apply = (fn: (d: MapDocument) => MapDocument, record = true) =>
    setHist((h) => {
      const next = fn(h.present);
      if (next === h.present) return h;
      return record
        ? { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] }
        : { ...h, present: next };
    });

  const beginStroke = () =>
    setHist((h) => ({
      past: [...h.past, h.present].slice(-HISTORY_LIMIT),
      present: h.present,
      future: [],
    }));

  const setField = (path: readonly string[], value: unknown) => apply((d) => setIn(d, path, value));

  const undo = () =>
    setHist((h) =>
      h.past.length === 0
        ? h
        : {
            past: h.past.slice(0, -1),
            present: h.past[h.past.length - 1]!,
            future: [h.present, ...h.future],
          },
    );
  const redo = () =>
    setHist((h) =>
      h.future.length === 0
        ? h
        : { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) },
    );

  const paint = (x: number, z: number, t: CanvasTool) => {
    if (t === 'view') return;
    const N = doc.def.size;
    if (t === 'raise' || t === 'lower') {
      apply((d) => sculptHeights(d, x, z, t === 'raise' ? 1 : -1), false);
      return;
    }
    const cells = cellsInBrush(N, x, z, MAP_LIMITS.brushRadius);
    apply((d) => paintTerrain(d, cells, t), false);
  };

  const switchTo = (next: MapDocument) => {
    saveDraft(doc);
    setHist({ past: [], present: next, future: [] });
    setNotice(null);
  };

  const onImport = async (file: File) => {
    try {
      const raw = JSON.parse(await file.text()) as unknown;
      const parsed = migrateMapDocument(raw);
      // Imported maps get a new id so they never overwrite a draft with the same id.
      const imported: MapDocument = { ...parsed, meta: { ...parsed.meta, id: newDraftId() } };
      switchTo(imported);
      setNotice(`Imported "${imported.meta.title}".`);
    } catch (e) {
      setNotice(`Import failed: ${(e as Error).message}`);
    }
  };

  const onExport = () => {
    const blob = new Blob([serializeMapDocument(doc)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.meta.title.replace(/[^A-Za-z0-9_-]+/g, '-') || 'map'}.siege-map.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onPlaytest = () => {
    if (validation.errors.length > 0) {
      setNotice('Fix the errors before playtest.');
      return;
    }
    if (!saveDraft(doc)) {
      setNotice('Browser storage is full: the draft was not saved.');
      return;
    }
    window.open(
      `/?dev=local&bot=medium&side=att&draft=${encodeURIComponent(doc.meta.id)}`,
      '_blank',
    );
  };

  const onPublish = async () => {
    if (!session) {
      setNotice('Log in to publish maps.');
      return;
    }
    if (validation.errors.length > 0) {
      setNotice('Fix the errors before publishing.');
      return;
    }
    try {
      const r = await publishMap(doc);
      setNotice(`Published to the workshop (version ${r.version}).`);
    } catch (e) {
      setNotice(`Publish failed: ${(e as Error).message}`);
    }
  };

  const onDelete = () => {
    if (!window.confirm(`Delete draft "${doc.meta.title}"?`)) return;
    deleteDraft(doc.meta.id);
    const rest = listDrafts();
    setDrafts(rest);
    setHist({ past: [], present: rest[0] ?? forkOfficial(newDraftId(), 'New map'), future: [] });
  };

  const toolHint = TOOLS.find((t) => t.id === tool)?.hint ?? '';
  const d = doc.def;
  const bakedHint = hasPaint
    ? ' Terrain is painted: hill, moat and forest settings no longer apply.'
    : '';

  return (
    <div className="editor-root" data-testid="map-editor">
      <header className="editor-top ui-panel">
        <span className="editor-brand">Map editor</span>
        <select
          aria-label="Drafts"
          value={doc.meta.id}
          onChange={(e) => {
            const next = loadDraft(e.target.value);
            if (next) switchTo(next);
          }}
        >
          {!drafts.some((x) => x.meta.id === doc.meta.id) && (
            <option value={doc.meta.id}>{doc.meta.title} (unsaved)</option>
          )}
          {drafts.map((x) => (
            <option key={x.meta.id} value={x.meta.id}>
              {x.meta.title}
            </option>
          ))}
        </select>
        <button className="ui-btn" onClick={() => switchTo(forkOfficial(newDraftId(), 'New map'))}>
          New from official
        </button>
        <button className="ui-btn" onClick={undo} disabled={hist.past.length === 0}>
          Undo
        </button>
        <button className="ui-btn" onClick={redo} disabled={hist.future.length === 0}>
          Redo
        </button>
        <button className="ui-btn" onClick={() => apply(clearPaint)} disabled={!hasPaint}>
          Clear paint
        </button>
        <label className="ui-btn editor-file">
          Import
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImport(f);
              e.target.value = '';
            }}
          />
        </label>
        <button className="ui-btn" onClick={onExport}>
          Export
        </button>
        <button
          className="ui-btn"
          onClick={() => void onPublish()}
          disabled={validation.errors.length > 0}
          title={session ? 'Publish a copy to the workshop' : 'Log in to publish'}
        >
          Publish
        </button>
        <button className="ui-btn danger" onClick={onDelete}>
          Delete draft
        </button>
        <button
          className="ui-btn primary"
          onClick={onPlaytest}
          disabled={validation.errors.length > 0}
          title={
            validation.errors.length > 0 ? 'Fix the errors first' : 'Play this map against a bot'
          }
        >
          Playtest
        </button>
        {notice && <span className="editor-notice">{notice}</span>}
      </header>

      <div className="editor-body">
        <aside className="editor-tools ui-panel">
          <div className="ui-label">Tool</div>
          {TOOLS.map((t) => (
            <button
              key={t.id}
              className={`ui-btn${tool === t.id ? ' active' : ''}`}
              onClick={() => setTool(t.id)}
            >
              {t.label}
            </button>
          ))}
          <p className="ui-muted editor-hint">
            {toolHint} Brush radius {MAP_LIMITS.brushRadius} m.
            {bakedHint}
          </p>
          <p className="ui-muted editor-hint">
            Colours: moat blue, forest green, bridge brown, keep and walls grey, core red. Green and
            blue dots are the spawns; magenta dots the tunnel exits.
          </p>
        </aside>

        <main className="editor-stage">
          <EditorCanvas
            doc={doc}
            built={built}
            tool={tool}
            onStrokeStart={beginStroke}
            onPaint={paint}
            onStrokeEnd={() => undefined}
          />
          <div className="ui-muted editor-coords">256 × 256 m. Drag on the map to paint.</div>
        </main>

        <aside className="editor-side">
          <section className="editor-section ui-panel">
            <div className="ui-label">Validation</div>
            {validation.errors.length === 0 && <div className="editor-ok">No errors.</div>}
            {validation.errors.map((e) => (
              <div key={e} className="ui-err">
                {e}
              </div>
            ))}
            {validation.warnings.map((w) => (
              <div key={w} className="ui-muted">
                Warning: {w}
              </div>
            ))}
          </section>

          <section className="editor-section ui-panel">
            <div className="ui-label">Map</div>
            <TextField
              label="Title"
              value={doc.meta.title}
              onCommit={(v) => setField(['meta', 'title'], v)}
            />
            <TextField
              label="Description"
              value={doc.meta.description}
              onCommit={(v) =>
                setField(['meta', 'description'], v.slice(0, MAP_LIMITS.maxDescriptionLength))
              }
            />
          </section>

          <section className="editor-section ui-panel">
            <div className="ui-label">Terrain</div>
            <NumField
              label="Hill x"
              value={d.hill.center.x}
              disabled={hasPaint}
              onCommit={(v) => setField(['def', 'hill', 'center', 'x'], v)}
            />
            <NumField
              label="Hill z"
              value={d.hill.center.z}
              disabled={hasPaint}
              onCommit={(v) => setField(['def', 'hill', 'center', 'z'], v)}
            />
            <NumField
              label="Hill radius"
              value={d.hill.radius}
              disabled={hasPaint}
              onCommit={(v) => setField(['def', 'hill', 'radius'], v)}
            />
            <NumField
              label="Hill height"
              value={d.hill.height}
              disabled={hasPaint}
              onCommit={(v) => setField(['def', 'hill', 'height'], v)}
            />
            <NumField
              label="Moat width"
              value={d.moat.width}
              disabled={hasPaint}
              onCommit={(v) => setField(['def', 'moat', 'width'], v)}
            />
            <NumField
              label="Forest from centre"
              value={d.forest.minDistFromCenter}
              disabled={hasPaint}
              onCommit={(v) => setField(['def', 'forest', 'minDistFromCenter'], v)}
            />
          </section>

          <section className="editor-section ui-panel">
            <div className="ui-label">Castle</div>
            <RectFields
              label="Outer wall"
              rect={d.outerWall.rect}
              onCommit={(r) => setField(['def', 'outerWall', 'rect'], r)}
            />
            <NumField
              label="Outer thickness"
              value={d.outerWall.thickness}
              onCommit={(v) => setField(['def', 'outerWall', 'thickness'], v)}
            />
            <RectFields
              label="Inner wall"
              rect={d.innerWall.rect}
              onCommit={(r) => setField(['def', 'innerWall', 'rect'], r)}
            />
            <NumField
              label="Inner thickness"
              value={d.innerWall.thickness}
              onCommit={(v) => setField(['def', 'innerWall', 'thickness'], v)}
            />
            <NumField
              label="Core x"
              value={d.core.center.x}
              onCommit={(v) => setField(['def', 'core', 'center', 'x'], v)}
            />
            <NumField
              label="Core z"
              value={d.core.center.z}
              onCommit={(v) => setField(['def', 'core', 'center', 'z'], v)}
            />
            <NumField
              label="Core radius"
              value={d.core.radius}
              onCommit={(v) => setField(['def', 'core', 'radius'], v)}
            />
            <TextField
              label="Tunnel exits"
              value={formatPoints(d.tunnelExits)}
              points
              onCommit={(v) => {
                const pts = parsePoints(v);
                if (pts) setField(['def', 'tunnelExits'], pts);
                else setNotice('Tunnel exits: use "x,z; x,z".');
              }}
            />
          </section>

          <section className="editor-section ui-panel">
            <div className="ui-label">Zones and routes</div>
            <RectFields
              label="Deploy zone"
              rect={d.deployZone}
              onCommit={(r) => setField(['def', 'deployZone'], r)}
            />
            <NumField
              label="Attacker spawn x"
              value={d.attackerSpawn.x}
              onCommit={(v) => setField(['def', 'attackerSpawn', 'x'], v)}
            />
            <NumField
              label="Attacker spawn z"
              value={d.attackerSpawn.z}
              onCommit={(v) => setField(['def', 'attackerSpawn', 'z'], v)}
            />
            <NumField
              label="Defender spawn x"
              value={d.defenderSpawn.x}
              onCommit={(v) => setField(['def', 'defenderSpawn', 'x'], v)}
            />
            <NumField
              label="Defender spawn z"
              value={d.defenderSpawn.z}
              onCommit={(v) => setField(['def', 'defenderSpawn', 'z'], v)}
            />
            {(['R1', 'R2', 'R3'] as const).map((id) => (
              <TextField
                key={id}
                label={`Route ${id}`}
                value={formatPoints(d.routes[id])}
                points
                onCommit={(v) => {
                  const pts = parsePoints(v);
                  if (pts) setField(['def', 'routes', id], pts);
                  else setNotice(`Route ${id}: use "x,z; x,z".`);
                }}
              />
            ))}
          </section>
        </aside>
      </div>
    </div>
  );
}

/** Number field that commits on blur or Enter. */
function NumField({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  disabled?: boolean;
  onCommit(v: number): void;
}) {
  return (
    <label className="editor-field">
      <span>{label}</span>
      <input
        key={value}
        type="number"
        step="any"
        defaultValue={value}
        disabled={disabled}
        onBlur={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v !== value) onCommit(v);
        }}
      />
    </label>
  );
}

/** Text field (title, description, point lists) that commits on blur. */
function TextField({
  label,
  value,
  points,
  onCommit,
}: {
  label: string;
  value: string;
  points?: boolean;
  onCommit(v: string): void;
}) {
  return (
    <label className="editor-field editor-field-wide">
      <span>{label}</span>
      {points ? (
        <textarea
          key={value}
          defaultValue={value}
          rows={2}
          onBlur={(e) => {
            if (e.target.value !== value) onCommit(e.target.value);
          }}
        />
      ) : (
        <input
          key={value}
          type="text"
          defaultValue={value}
          onBlur={(e) => {
            if (e.target.value !== value) onCommit(e.target.value);
          }}
        />
      )}
    </label>
  );
}

/** A rectangle as four numbers. */
function RectFields({
  label,
  rect,
  onCommit,
}: {
  label: string;
  rect: { x0: number; z0: number; x1: number; z1: number };
  onCommit(r: { x0: number; z0: number; x1: number; z1: number }): void;
}) {
  const keys = ['x0', 'z0', 'x1', 'z1'] as const;
  return (
    <div className="editor-rect">
      <span className="ui-muted">{label}</span>
      {keys.map((k) => (
        <input
          key={`${k}-${rect[k]}`}
          type="number"
          aria-label={`${label} ${k}`}
          defaultValue={rect[k]}
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v !== rect[k]) onCommit({ ...rect, [k]: v });
          }}
        />
      ))}
    </div>
  );
}
