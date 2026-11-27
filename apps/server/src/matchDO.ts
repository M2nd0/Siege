import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

/** One authoritative match (TECH_PLAN §9.2). Implemented in P9. */
export class MatchDO extends DurableObject<Env> {
  override async fetch(_request: Request): Promise<Response> {
    return new Response('MatchDO not implemented yet', { status: 501 });
  }
}
