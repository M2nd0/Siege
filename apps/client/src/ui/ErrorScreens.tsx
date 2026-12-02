/**
 * Error and edge screens (TECH_PLAN §11.1, P15-4). `ErrorModal` serves both real failures and
 * the dev flag `?simulateError=version|unavailable|auth|cancelled|opponent`.
 */
import { signOut } from '../auth/supabase';
import { Btn } from './Btn';

export type ErrorKind = 'version' | 'unavailable' | 'auth' | 'cancelled';
export const ERROR_KINDS: readonly ErrorKind[] = ['version', 'unavailable', 'auth', 'cancelled'];

const TEXT: Record<ErrorKind, string> = {
  version: 'New version available — reload',
  unavailable: 'Server unavailable',
  auth: 'Session expired — please log in again',
  cancelled: 'Matchmaking cancelled',
};

/** Maps a server error code to the screen shown for it. */
export const kindOfCode = (code: string): ErrorKind =>
  code === 'VERSION' ? 'version' : code === 'AUTH' ? 'auth' : 'unavailable';

export function ErrorModal({ kind, message }: { kind: ErrorKind; message?: string }) {
  const home = (): void => {
    window.location.href = '/';
  };
  return (
    <div className="ui-modal-back" data-testid="error-screen" data-kind={kind}>
      <div className="ui-modal">
        <div className="ui-result bad" data-testid="error-text">
          {kind === 'unavailable' && message ? message : TEXT[kind]}
        </div>
        {kind === 'version' && (
          <Btn
            className="primary"
            data-testid="error-reload"
            onClick={() => window.location.reload()}
          >
            Reload
          </Btn>
        )}
        {kind === 'unavailable' && (
          <Btn
            className="primary"
            data-testid="error-retry"
            onClick={() => window.location.reload()}
          >
            Retry
          </Btn>
        )}
        {kind === 'auth' && (
          <Btn
            className="primary"
            data-testid="error-login"
            onClick={() =>
              void signOut().finally(() => {
                window.location.href = '/?login=1';
              })
            }
          >
            Log in
          </Btn>
        )}
        <Btn data-testid="error-menu" onClick={home}>
          Main menu
        </Btn>
      </div>
    </div>
  );
}

/** The `simulateError` value, if it names a full-screen error. */
export function simulatedKind(search: string): ErrorKind | null {
  const v = new URLSearchParams(search).get('simulateError');
  return (ERROR_KINDS as readonly string[]).includes(v ?? '') ? (v as ErrorKind) : null;
}

export const simulatesOpponent = (search: string): boolean =>
  new URLSearchParams(search).get('simulateError') === 'opponent';
