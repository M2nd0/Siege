import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

/** Singleton ranked matchmaking queue (TECH_PLAN §9.4). Implemented in P10. */
export class MatchmakerDO extends DurableObject<Env> {
  override async fetch(_request: Request): Promise<Response> {
    return new Response('MatchmakerDO not implemented yet', { status: 501 });
  }
}
