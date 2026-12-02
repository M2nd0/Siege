import { MsgType, PROTOCOL_VERSION, decodeMsg, encodeMsg, type ServerMsg } from '@siege/shared';
import { useEffect, useRef, useState } from 'react';
import { authToken } from '../auth/supabase';
import { createBotMatch } from '../net/api';
import { Btn } from './Btn';

/** Ranked queue screen: timer, "Play vs bot" after 30 s, cancel (P10-4). */
export function Matchmaking({ onCancel }: { onCancel: () => void }) {
  const [seconds, setSeconds] = useState(0);
  const [offer, setOffer] = useState(false);
  const [error, setError] = useState('');
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    void authToken().then((token) => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(
        `${proto}://${window.location.host}/ws/mm?token=${encodeURIComponent(token)}`,
      );
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      ws.onopen = () =>
        ws.send(
          encodeMsg([MsgType.hello, { protocolVersion: PROTOCOL_VERSION, clientBuild: 'web' }]),
        );
      ws.onmessage = (ev) => {
        const [type, payload] = decodeMsg<ServerMsg>(new Uint8Array(ev.data as ArrayBuffer));
        if (type === MsgType.matchFound) {
          closed = true;
          ws.close();
          window.location.href = `/?match=${(payload as { matchId: string }).matchId}`;
        } else if (type === MsgType.offerBot) setOffer(true);
        else if (type === MsgType.error) {
          const e = payload as { code: string; message: string };
          setError(e.code === 'AUTH' ? 'Log in to play ranked matches' : e.message);
        }
      };
      ws.onclose = () => {
        if (!closed) setError((e) => e || 'Connection lost');
      };
    });
    return () => {
      closed = true;
      clearInterval(t);
      wsRef.current?.close();
    };
  }, []);

  const bot = async (): Promise<void> => {
    try {
      const { matchId } = await createBotMatch('medium');
      window.location.href = `/?match=${matchId}`;
    } catch {
      setError('Server unavailable');
    }
  };

  return (
    <div data-testid="matchmaking" className="menu-col">
      <div className="ui-big">Searching for an opponent…</div>
      <div className="ui-muted" data-testid="mm-timer">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </div>
      {offer && (
        <Btn className="primary" data-testid="mm-bot" onClick={() => void bot()}>
          Play vs bot
        </Btn>
      )}
      <Btn data-testid="mm-cancel" onClick={onCancel}>
        Cancel
      </Btn>
      {error && <div className="ui-err">{error}</div>}
    </div>
  );
}
