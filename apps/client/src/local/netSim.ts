/**
 * Simulated network for the local sim source (TECH_PLAN §11.2 `?latency&jitter&loss`).
 * `latency` is the round trip (ms): each direction gets half of it plus a uniform
 * `0..jitter` ms. WebSocket runs over TCP, so a "lost" packet is not dropped: it is
 * retransmitted one round trip later, and messages keep their order (head-of-line blocking).
 */
export interface NetParams {
  latency: number;
  jitter: number;
  loss: number;
}

export const NO_NET: NetParams = { latency: 0, jitter: 0, loss: 0 };

export class NetLink<T> {
  private lastDelivery = 0;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private readonly p: NetParams,
    private readonly deliver: (msg: T) => void,
    private readonly random: () => number = Math.random,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Delivery time (absolute ms) for a message sent at `sentAt`. */
  deliveryTime(sentAt: number): number {
    let delay = this.p.latency / 2 + this.random() * this.p.jitter;
    if (this.p.loss > 0 && this.random() < this.p.loss) delay += Math.max(this.p.latency, 1);
    const at = Math.max(sentAt + delay, this.lastDelivery);
    this.lastDelivery = at;
    return at;
  }

  send(msg: T): void {
    if (this.p.latency <= 0 && this.p.jitter <= 0 && this.p.loss <= 0) {
      this.deliver(msg);
      return;
    }
    const now = this.now();
    const at = this.deliveryTime(now);
    const id = setTimeout(
      () => {
        this.timers.delete(id);
        this.deliver(msg);
      },
      Math.max(0, at - now),
    );
    this.timers.add(id);
  }

  close(): void {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }
}
