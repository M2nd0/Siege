/** Settings screen (TECH_PLAN §11.7, P15-2): controls, mouse sensitivity, graphics, audio. */
import {
  AUDIO_CHANNELS,
  GFX_LEVELS,
  HERO_VIEW,
  type AudioChannel,
  type GfxLevel,
} from '@siege/shared';
import { useEffect, useState } from 'react';
import { audio } from '../audio/AudioManager';
import { getGfxLevel, setGfxLevel } from '../fx/gfx';
import { ACTIONS, keyLabel, keyOf, resetKeys, setKey, type ActionDef } from '../settings/keys';
import { SENS_RANGE, getSensitivity, setSensitivity } from '../settings/prefs';
import { Btn } from './Btn';

const GROUPS: { title: string; modes: ActionDef['mode'][] }[] = [
  { title: 'Commander mode', modes: ['commander'] },
  { title: 'Hero mode', modes: ['hero'] },
  { title: 'Both modes', modes: ['both'] },
];

export function Settings({ onBack }: { onBack: () => void }) {
  const [, force] = useState(0);
  const [listening, setListening] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [sens, setSens] = useState(getSensitivity() / HERO_VIEW.sensitivity);
  const [gfx, setGfx] = useState<GfxLevel>(getGfxLevel());
  const [vols, setVols] = useState<Record<AudioChannel, number>>(
    () =>
      Object.fromEntries(AUDIO_CHANNELS.map((c) => [c, audio.getVolume(c)])) as Record<
        AudioChannel,
        number
      >,
  );

  useEffect(() => {
    if (!listening) return;
    const onKey = (ev: KeyboardEvent): void => {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.code === 'Escape') {
        setListening(null);
        return;
      }
      const r = setKey(listening as never, ev.code);
      setMsg(r.ok ? '' : `${keyLabel(ev.code)} is already used by "${r.conflict}"`);
      setListening(null);
      force((n) => n + 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening]);

  return (
    <div className="set-root" data-testid="settings">
      <h3>Controls</h3>
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="ui-muted">{g.title}</div>
          {ACTIONS.filter((a) => (g.modes as string[]).includes(a.mode)).map((a) => (
            <div key={a.id} className="set-keyrow">
              <span>{a.label}</span>
              <Btn
                active={listening === a.id}
                data-testid={`key-${a.id}`}
                onClick={() => {
                  setMsg('');
                  setListening(a.id);
                }}
              >
                {listening === a.id ? 'Press a key…' : keyLabel(keyOf(a.id))}
              </Btn>
            </div>
          ))}
        </div>
      ))}
      <div className="unlocks-note ui-muted">Esc, digits and mouse buttons are fixed.</div>
      {msg && (
        <div className="ui-err" data-testid="key-conflict">
          {msg}
        </div>
      )}
      <Btn
        data-testid="keys-reset"
        onClick={() => {
          resetKeys();
          setMsg('');
          force((n) => n + 1);
        }}
      >
        Reset controls to defaults
      </Btn>
      <h3>Mouse</h3>
      <label className="ui-row">
        Sensitivity
        <input
          type="range"
          min={SENS_RANGE.min}
          max={SENS_RANGE.max}
          step={0.05}
          data-testid="sensitivity"
          value={sens}
          onChange={(ev) => {
            const v = Number(ev.target.value);
            setSens(v);
            setSensitivity(v * HERO_VIEW.sensitivity);
          }}
        />
      </label>
      <h3>Graphics</h3>
      <label className="ui-row" data-testid="gfx-setting">
        Preset
        <select
          data-testid="gfx-select"
          value={gfx}
          onChange={(ev) => {
            const l = ev.target.value as GfxLevel;
            setGfxLevel(l);
            setGfx(l);
          }}
        >
          {GFX_LEVELS.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <h3>Audio</h3>
      <div data-testid="audio-settings">
        {AUDIO_CHANNELS.map((c) => (
          <label key={c} className="ui-row">
            {c}
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              data-testid={`volume-${c}`}
              value={vols[c]}
              onChange={(ev) => {
                const v = Number(ev.target.value);
                audio.setVolume(c, v);
                setVols((o) => ({ ...o, [c]: v }));
              }}
            />
          </label>
        ))}
      </div>
      <Btn data-testid="settings-back" onClick={onBack}>
        Back
      </Btn>
    </div>
  );
}
