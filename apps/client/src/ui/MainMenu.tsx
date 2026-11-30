import {
  BOT_LEVELS,
  normalizeRoomCode,
  type BotLevel,
  type FirstAttackerChoice,
} from '@siege/shared';
import { useState } from 'react';
import { createBotMatch, createRoom, getRoom } from '../net/api';
import { Btn } from './Btn';

type Screen = 'main' | 'bot' | 'room' | 'join';

/** Main menu (P9 subset): online bot match, private room (create / join). Full menus are P15. */
export function MainMenu() {
  const [screen, setScreen] = useState<Screen>('main');
  const [difficulty, setDifficulty] = useState<BotLevel>('medium');
  const [first, setFirst] = useState<FirstAttackerChoice>('random');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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
      {screen === 'main' && (
        <>
          <Btn className="primary" data-testid="menu-bot" onClick={() => setScreen('bot')}>
            Play vs bot
          </Btn>
          <Btn data-testid="menu-create-room" onClick={() => setScreen('room')}>
            Create private room
          </Btn>
          <Btn data-testid="menu-join-room" onClick={() => setScreen('join')}>
            Join with code
          </Btn>
        </>
      )}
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
      {screen !== 'main' && <Btn onClick={() => setScreen('main')}>Back</Btn>}
      {error && (
        <div className="err" data-testid="menu-error">
          {error}
        </div>
      )}
    </div>
  );
}
