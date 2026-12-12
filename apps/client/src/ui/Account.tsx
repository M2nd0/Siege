import { useState } from 'react';
import {
  needsNickname,
  saveNickname,
  signIn,
  signInGoogle,
  signOut,
  signUp,
  useAuth,
} from '../auth/supabase';
import { Btn } from './Btn';

/** E-mail register / login, Google, back to guest play (P10-2). */
export function AuthPanel({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    setBusy(true);
    const err = await (mode === 'login' ? signIn : signUp)(email.trim(), password);
    setBusy(false);
    if (err) setMsg(err);
    else if (mode === 'login') onDone();
    else onDone();
  };

  return (
    <>
      <div className="ui-row">
        <Btn active={mode === 'login'} onClick={() => setMode('login')}>
          Log in
        </Btn>
        <Btn active={mode === 'register'} onClick={() => setMode('register')}>
          Register
        </Btn>
      </div>
      <input
        data-testid="auth-email"
        type="email"
        placeholder="e-mail"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        data-testid="auth-password"
        type="password"
        placeholder="password (min 6)"
        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && void submit()}
      />
      <Btn
        className="primary"
        disabled={busy}
        data-testid="auth-submit"
        onClick={() => void submit()}
      >
        {mode === 'login' ? 'Log in' : 'Create account'}
      </Btn>
      <Btn
        data-testid="auth-google"
        onClick={() => void signInGoogle().then((e) => e && setMsg(e))}
      >
        Continue with Google
      </Btn>
      <Btn data-testid="auth-guest" onClick={onDone}>
        Play as guest
      </Btn>
      {msg && (
        <div className="ui-err" data-testid="auth-error">
          {msg}
        </div>
      )}
    </>
  );
}

/** Shown while the account still has the generated nickname. */
export function NicknameSetup() {
  const { profile } = useAuth();
  const [nick, setNick] = useState('');
  const [err, setErr] = useState('');
  if (!needsNickname(profile)) return null;
  const save = async (): Promise<void> => setErr((await saveNickname(nick.trim())) ?? '');
  return (
    <div className="ui-modal" data-testid="nickname-setup">
      <div className="ui-big">Choose a nickname</div>
      <div className="ui-muted">3–16 letters, digits or _</div>
      <input
        data-testid="nickname-input"
        value={nick}
        maxLength={16}
        onChange={(e) => setNick(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && void save()}
      />
      <Btn className="primary" data-testid="nickname-save" onClick={() => void save()}>
        Save
      </Btn>
      <Btn onClick={() => void signOut()}>Log out</Btn>
      {err && (
        <div className="ui-err" data-testid="nickname-error">
          {err}
        </div>
      )}
    </div>
  );
}
