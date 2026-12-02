import {
  BOT_LEVELS,
  normalizeRoomCode,
  type BotLevel,
  type FirstAttackerChoice,
} from '@siege/shared';
import { useEffect, useState } from 'react';
import { AUDIO_CHANNELS, GFX_LEVELS, type AudioChannel, type GfxLevel } from '@siege/shared';
import { audio } from '../audio/AudioManager';
import { getGfxLevel, setGfxLevel } from '../fx/gfx';
import { createBotMatch, createRoom, getRoom } from '../net/api';
import { signOut, useAuth } from '../auth/supabase';
import { AuthPanel, NicknameSetup } from './Account';
import { Matchmaking } from './Matchmaking';
import { Leaderboard, LeagueBadge, ProfileScreen } from './Social';
import { UnlocksScreen } from './Unlocks';
import { Btn } from './Btn';

type Screen =
  'main' | 'bot' | 'room' | 'join' | 'auth' | 'mm' | 'profile' | 'leaderboard' | 'unlocks';

/** Main menu (P9 subset): online bot match, private room (create / join). Full menus are P15. */
export function MainMenu() {
  const [screen, setScreen] = useState<Screen>('main');
  const [difficulty, setDifficulty] = useState<BotLevel>('medium');
  const [first, setFirst] = useState<FirstAttackerChoice>('random');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [gfx, setGfx] = useState<GfxLevel>(getGfxLevel());
  const [error, setError] = useState('');
  const { session, profile } = useAuth();
  const [vols, setVols] = useState<Record<AudioChannel, number>>(
    () =>
      Object.fromEntries(AUDIO_CHANNELS.map((c) => [c, audio.getVolume(c)])) as Record<
        AudioChannel,
        number
      >,
  );

  // Menu music: the prep loop (the context starts on the first click or key press).
  useEffect(() => {
    audio.playLoop('prep');
    return () => audio.stopMusic();
  }, []);

  const run = async (fn: () => Promise<string>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      window.location.href = await fn();
    } catch (e) {
      setBusy(false);
      setError(
        e instanceof Error && e.message === 'NOT_FOUND' ? 'Room not found' : 'Server unavailable',
      );
    }
  };

  const join = (): Promise<void> =>
    run(async () => {
      const c = normalizeRoomCode(code);
      if (!c) throw new Error('NOT_FOUND');
      const room = await getRoom(c);
      if (room.state === 'ENDED' || room.players >= 2) throw new Error('NOT_FOUND');
      return `/?room=${c}`;
    });

  return (
    <div className="menu" data-testid="menu">
      <NicknameSetup />
      {screen === 'main' && (
        <>
          <div className="account" data-testid="account-bar">
            {session && profile ? (
              <>
                <span data-testid="account-name">{profile.nickname}</span>
                <LeagueBadge elo={profile.elo} />
                <span className="muted">
                  {profile.elo} · Lv {profile.level}
                </span>
                <Btn data-testid="logout" onClick={() => void signOut()}>
                  Log out
                </Btn>
              </>
            ) : (
              <>
                <span className="muted">Guest</span>
                <Btn data-testid="menu-login" onClick={() => setScreen('auth')}>
                  Log in / Register
                </Btn>
              </>
            )}
          </div>
          <Btn
            className="primary"
            data-testid="menu-quick"
            onClick={() => setScreen(session ? 'mm' : 'auth')}
          >
            Quick match (ranked)
          </Btn>
          <Btn className="primary" data-testid="menu-bot" onClick={() => setScreen('bot')}>
            Play vs bot
          </Btn>
          <Btn data-testid="menu-create-room" onClick={() => setScreen('room')}>
            Create private room
          </Btn>
          <Btn data-testid="menu-join-room" onClick={() => setScreen('join')}>
            Join with code
          </Btn>
          <label className="row muted" data-testid="gfx-setting">
            Graphics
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
          <details className="muted" data-testid="audio-settings">
            <summary>Audio</summary>
            {AUDIO_CHANNELS.map((c) => (
              <label key={c} className="row">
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
          </details>
          {session && (
            <div className="row">
              <Btn data-testid="menu-profile" onClick={() => setScreen('profile')}>
                Profile
              </Btn>
              <Btn data-testid="menu-unlocks" onClick={() => setScreen('unlocks')}>
                Unlocks
              </Btn>
              <Btn data-testid="menu-leaderboard" onClick={() => setScreen('leaderboard')}>
                Leaderboard
              </Btn>
            </div>
          )}
        </>
      )}
      {screen === 'auth' && <AuthPanel onDone={() => setScreen('main')} />}
      {screen === 'mm' && <Matchmaking onCancel={() => setScreen('main')} />}
      {screen === 'profile' && <ProfileScreen onBack={() => setScreen('main')} />}
      {screen === 'unlocks' && <UnlocksScreen onBack={() => setScreen('main')} />}
      {screen === 'leaderboard' && <Leaderboard onBack={() => setScreen('main')} />}
      {screen === 'bot' && (
        <>
          <div className="muted">Bot difficulty</div>
          <div className="row">
            {BOT_LEVELS.map((l) => (
              <Btn key={l} active={difficulty === l} onClick={() => setDifficulty(l)}>
                {l}
              </Btn>
            ))}
          </div>
          <Btn
            className="primary"
            disabled={busy}
            data-testid="start-bot"
            onClick={() =>
              void run(async () => `/?match=${(await createBotMatch(difficulty)).matchId}`)
            }
          >
            Start
          </Btn>
        </>
      )}
      {screen === 'room' && (
        <>
          <div className="muted">First attacker</div>
          <div className="row">
            {(['creator', 'joiner', 'random'] as const).map((f) => (
              <Btn key={f} active={first === f} onClick={() => setFirst(f)}>
                {f === 'creator' ? 'Me' : f === 'joiner' ? 'Friend' : 'Random'}
              </Btn>
            ))}
          </div>
          <Btn
            className="primary"
            disabled={busy}
            data-testid="create-room"
            onClick={() => void run(async () => `/?room=${(await createRoom(first)).code}`)}
          >
            Create room
          </Btn>
        </>
      )}
      {screen === 'join' && (
        <>
          <div className="row">
            <input
              data-testid="room-code-input"
              value={code}
              maxLength={6}
              placeholder="CODE"
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void join()}
            />
          </div>
          <Btn
            className="primary"
            disabled={busy}
            data-testid="join-room"
            onClick={() => void join()}
          >
            Join
          </Btn>
        </>
      )}
      {['bot', 'room', 'join', 'auth'].includes(screen) && (
        <Btn onClick={() => setScreen('main')}>Back</Btn>
      )}
      {error && (
        <div className="err" data-testid="menu-error">
          {error}
        </div>
      )}
    </div>
  );
}
