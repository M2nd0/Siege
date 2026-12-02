/**
 * Ties one match to the audio manager (TECH_PLAN §14.2): sim events → positional cues, phases →
 * music, announcements → their horn or alarm cue, camera → listener. Owns nothing that outlives
 * the match: `dispose` stops every voice and music node.
 */
import type { Phase, PlayerIdx, Side } from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import type { AnnounceOut } from '../game/announcer';
import type { CueId } from './cues';
import { cuesForEvent, type EventCtx } from './events';
import {
  MUSIC_START,
  musicReduce,
  type LoopId,
  type MusicInput,
  type MusicState,
  type StingerId,
} from './music';

/** What the director needs from the audio manager (a fake in tests). */
export interface AudioSink {
  play(cue: CueId, at?: { x?: number; z?: number }): boolean;
  playLoop(id: LoopId): void;
  playStinger(id: StingerId): void;
  setListener(x: number, z: number, rightX: number, rightZ: number): void;
  stopAll(): void;
}

export interface MatchView extends Omit<EventCtx, 'side' | 'me'> {
  side: Side;
  me: PlayerIdx;
}

export class AudioDirector {
  private music: MusicState = MUSIC_START;

  constructor(
    private readonly sink: AudioSink,
    private readonly view: () => MatchView,
  ) {}

  private feedMusic(input: MusicInput): void {
    const r = musicReduce(this.music, input);
    this.music = r.state;
    if (r.action?.type === 'loop') this.sink.playLoop(r.action.id);
    else if (r.action?.type === 'stinger') this.sink.playStinger(r.action.id);
  }

  /** Match start: the prep loop (the first phase event follows). */
  start(phase: Phase = 'PREP'): void {
    this.feedMusic({ t: 'phase', phase });
  }

  onEvents(events: readonly SimEvent[]): void {
    const v = this.view();
    for (const ev of events) {
      for (const c of cuesForEvent(ev, v)) this.sink.play(c.cue, { x: c.x, z: c.z });
      if (ev.t === 'phase') this.feedMusic({ t: 'phase', phase: ev.phase });
      else if (ev.t === 'round_end')
        this.feedMusic({ t: 'round_end', winner: ev.winner, me: v.me });
      else if (ev.t === 'match_end')
        this.feedMusic({ t: 'match_end', winner: ev.winner, me: v.me });
    }
  }

  /** The match-end message (online and local): the final stinger. */
  onMatchEnd(winner: PlayerIdx | null): void {
    this.feedMusic({ t: 'match_end', winner, me: this.view().me });
  }

  onAnnounce = (a: AnnounceOut): void => {
    this.sink.play(a.cue);
  };

  setListener(x: number, z: number, rightX: number, rightZ: number): void {
    this.sink.setListener(x, z, rightX, rightZ);
  }

  dispose(): void {
    this.music = MUSIC_START;
    this.sink.stopAll();
  }
}
