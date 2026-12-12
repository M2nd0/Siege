import {
  BOT_LEVELS,
  normalizeRoomCode,
  type BotLevel,
  type FirstAttackerChoice,
} from '@siege/shared';
import { useEffect, useState } from 'react';
import { audio } from '../audio/AudioManager';
import { tutorialPromptDismissed, dismissTutorialPrompt, tutorialSeen } from '../tutorial/complete';
import { Settings } from './Settings';
import { runGfxProbe } from '../fx/gfxProbe';
import { createBotMatch, createRoom, getRoom } from '../net/api';
import { signOut, useAuth } from '../auth/supabase';
import { AuthPanel, NicknameSetup } from './Account';
import { Matchmaking } from './Matchmaking';
import { Leaderboard, LeagueBadge, ProfileScreen } from './Social';
import { UnlocksScreen } from './Unlocks';
import { Btn } from './Btn';
import { Workshop } from './Workshop';

type Screen =
  | 'main'
  | 'bot'
  | 'room'
  | 'join'
  | 'auth'
  | 'mm'
  | 'profile'
  | 'leaderboard'
  | 'workshop'
  | 'unlocks'
  | 'settings';

/** Main menu (P9 subset): online bot match, private room (create / join). Full menus are P15. */
export function MainMenu() {
  const [screen, setScreen] = useState<Screen>(() => {
    const q = new URLSearchParams(window.location.search);
    return q.get('login') === '1' ? 'auth' : q.get('quick') === '1' ? 'mm' : 'main';
  });
  const [notice, setNotice] = useState('');
  const [promptTutorial, setPromptTutorial] = useState(
    () => !tutorialSeen() && !tutorialPromptDismissed(),
  );
  const [difficulty, setDifficulty] = useState<BotLevel>('medium');
  const [first, setFirst] = useState<FirstAttackerChoice>('random');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { session, profile } = useAuth();
  // First start: a 2 s frame-time probe picks the graphics preset (stored once; Settings override).
  useEffect(() => {
    const probe = runGfxProbe();
    return () => probe.cancel();
  }, []);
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
    <div className="menu-card" data-testid="menu">
      <NicknameSetup />
      {screen === 'main' && (
        <>
          {promptTutorial && (
            <div className="ui-panel tut-prompt" data-testid="tutorial-prompt">
              <div>New here? Learn the basics in a short tutorial (2 rounds).</div>
              <div className="ui-row">
                <Btn
                  className="primary"
                  data-testid="tutorial-prompt-start"
                  onClick={() => {
                    dismissTutorialPrompt();
                    window.location.href = '/?tutorial=1';
                  }}
                >
                  Start tutorial
                </Btn>
                <Btn
                  data-testid="tutorial-prompt-later"
                  onClick={() => {
                    dismissTutorialPrompt();
                    setPromptTutorial(false);
                  }}
                >
                  Not now
                </Btn>
              </div>
            </div>
          )}
          {notice && (
            <div className="ui-muted" data-testid="menu-notice">
              {notice}
            </div>
          )}
          <div className="profile-account" data-testid="account-bar">
            {session && profile ? (
              <>
                <span data-testid="account-name">{profile.nickname}</span>
                <LeagueBadge elo={profile.elo} />
                <span className="ui-muted">
                  {profile.elo} · Lv {profile.level}
                </span>
                <Btn data-testid="logout" onClick={() => void signOut()}>
                  Log out
                </Btn>
              </>
            ) : (
              <>
                <span className="ui-muted">Guest</span>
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
          <div className="ui-row">
            <Btn data-testid="menu-profile" onClick={() => setScreen(session ? 'profile' : 'auth')}>
              Profile
            </Btn>
            <Btn data-testid="menu-unlocks" onClick={() => setScreen(session ? 'unlocks' : 'auth')}>
              Unlocks
            </Btn>
            <Btn data-testid="menu-leaderboard" onClick={() => setScreen('leaderboard')}>
              Leaderboard
            </Btn>
            <Btn data-testid="menu-workshop" onClick={() => setScreen('workshop')}>
              Workshop
            </Btn>
          </div>
          <div className="ui-row">
            <Btn
              data-testid="menu-tutorial"
              onClick={() => (window.location.href = '/?tutorial=1')}
            >
              Tutorial
            </Btn>
            <Btn data-testid="menu-settings" onClick={() => setScreen('settings')}>
              Settings
            </Btn>
          </div>
        </>
      )}
      {screen === 'settings' && <Settings onBack={() => setScreen('main')} />}
      {screen === 'auth' && <AuthPanel onDone={() => setScreen('main')} />}
      {screen === 'mm' && (
        <Matchmaking
          onCancel={() => {
            setNotice('Matchmaking cancelled');
            setScreen('main');
          }}
        />
      )}
      {screen === 'profile' && <ProfileScreen onBack={() => setScreen('main')} />}
      {screen === 'unlocks' && <UnlocksScreen onBack={() => setScreen('main')} />}
      {screen === 'leaderboard' && <Leaderboard onBack={() => setScreen('main')} />}
      {screen === 'workshop' && <Workshop onBack={() => setScreen('main')} />}
      {screen === 'bot' && (
        <>
          <div className="ui-muted">Bot difficulty</div>
          <div className="ui-row">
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
          <div className="ui-muted">First attacker</div>
          <div className="ui-row">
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
          <div className="ui-row">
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
        <div className="ui-err" data-testid="menu-error">
          {error}
        </div>
      )}
    </div>
  );
}
