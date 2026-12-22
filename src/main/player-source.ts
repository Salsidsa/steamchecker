// What a site the app asks about players (csrep.gg, csst.at) looks like from the outside: give it Steam IDs, get
// an answer for each of them. How a site is asked (its pace, Cloudflare's check) stays inside its adapter:
// csrep.ts, csst.ts.
//
// The one thing a caller has to know: "nothing" and "missed" are different answers. "nothing" is the site saying it
// doesn't know the player, and is worth remembering. "missed" is the site not having said anything, and is worth asking
// again. A lookup never throws, and never leaves a player out: a problem is the answer of the players it cost.

import { warn } from "./logger";

/**
 * Why a site has no answer for a player:
 * - "check": Cloudflare wants the person to pass its check;
 * - "busy": the site says it is asked too much (HTTP 429), so it is left alone for now;
 * - "unavailable": the site didn't answer, or answered with an error;
 * - "broken": the app couldn't make sense of the answer (a bug here, or the site changed).
 */
export type MissReason = "check" | "busy" | "unavailable" | "broken";

export interface Missed {
  kind: "missed";
  reason: MissReason;
  /** What happened, in one line for the window and the log. */
  detail: string;
}

export interface Data<T> {
  kind: "data";
  data: T;
  /** The site hadn't finished answering: worth showing, but not worth remembering, and worth asking again. */
  unfinished?: boolean;
}

export type PlayerAnswer<T> = Data<T> | { kind: "nothing" } | Missed;

export type PlayerAnswers<T> = ReadonlyMap<string, PlayerAnswer<T>>;

export interface PlayerSource<T> {
  /** False while the site isn't to be asked at all (switched off). */
  readonly enabled: boolean;
  /** An answer for every one of the players. Never throws. */
  lookup(steamIds: string[]): Promise<PlayerAnswers<T>>;
}

/** A site that isn't there. */
export const NO_SOURCE: PlayerSource<never> = { enabled: false, lookup: async () => new Map() };

export const NOTHING: PlayerAnswer<never> = { kind: "nothing" };

export function missed(reason: MissReason, detail: string): Missed {
  return { kind: "missed", reason, detail: (detail.split(/\r?\n/, 1)[0] ?? "").trim().slice(0, 200) };
}

/** The answer's data, when it has any. */
export function dataOf<T>(answer: PlayerAnswer<T> | undefined): T | undefined {
  return answer?.kind === "data" ? answer.data : undefined;
}

/** The site has said all it has to say about the player. */
export function isSettled(answer: PlayerAnswer<unknown>): boolean {
  return answer.kind === "data" ? !answer.unfinished : answer.kind === "nothing";
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message || e.name : String(e);
}

// ------------------------------------------------------------------ for the adapters

const STEAM64_RE = /^\d{17}$/;
/** What a site says to one player's question and would say to all of them. */
const STOPPING: ReadonlySet<MissReason> = new Set<MissReason>(["check", "busy"]);

/** How hard a site may be asked. */
export interface Pace {
  /** Players asked about at once. */
  concurrency: number;
  /** The pause between one request and the next, per worker (ms; up to a third more is added at random). Default: none. */
  delayMs?: number;
  /** Ask about the first player alone, and nobody else when that fails: the site is down, or wants its check passed. */
  firstAlone?: boolean;
}

/**
 * Asks a site about each player at its pace. The check and "too many requests" are the same for everybody, so
 * they stop the batch: whoever wasn't asked yet is missed for the same reason. Any other failure costs only its own player.
 */
export async function askEach<T>(
  steamIds: string[],
  ask: (steamId: string) => Promise<PlayerAnswer<T>>,
  pace: Pace,
): Promise<Map<string, PlayerAnswer<T>>> {
  const out = new Map<string, PlayerAnswer<T>>();
  const queue: string[] = [];
  for (const id of new Set(steamIds)) {
    if (STEAM64_RE.test(id)) queue.push(id);
    else out.set(id, NOTHING); // no site knows it, and it must not end up in a URL
  }
  let next = 0;
  let stopped: Missed | null = null;

  const askNext = async (): Promise<void> => {
    const id = queue[next++];
    const answer = await ask(id).catch((e: unknown) => missed("broken", errorText(e)));
    out.set(id, answer);
    if (answer.kind === "missed" && STOPPING.has(answer.reason)) stopped ??= answer;
  };
  const pause = (): Promise<void> => {
    const ms = pace.delayMs ?? 0;
    return ms > 0 ? new Promise((r) => setTimeout(r, ms + Math.random() * (ms / 3))) : Promise.resolve();
  };

  if (pace.firstAlone && queue.length > 0) {
    await askNext();
    const first = out.get(queue[0]);
    if (first?.kind === "missed") stopped ??= first;
  }
  const worker = async (): Promise<void> => {
    let asked = pace.firstAlone === true;
    while (next < queue.length && !stopped) {
      if (asked) await pause();
      asked = true;
      if (next < queue.length && !stopped) await askNext();
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, pace.concurrency), queue.length) }, worker));

  if (stopped) for (const id of queue) if (!out.has(id)) out.set(id, stopped);
  return out;
}

// ------------------------------------------------------------------ for the app

/** How a site fared in one lookup, all its players together. */
export interface SourceStatus {
  state: "ok" | "check" | "unavailable";
  /** What happened, in one line; null when it is fine. */
  detail: string | null;
  /** It had no time for some of the players (HTTP 429): they are asked about again in a minute. */
  busy?: boolean;
}

/** A site that answered for anybody is fine, unless it wants its check passed. */
function statusOf(answers: Iterable<PlayerAnswer<unknown>>): SourceStatus {
  let settled = false;
  let busy = false;
  let unavailable: Missed | null = null;
  for (const a of answers) {
    if (a.kind !== "missed") settled = true;
    else if (a.reason === "busy") busy = true;
    else if (a.reason === "check") return { state: "check", detail: a.detail };
    else unavailable ??= a;
  }
  if (unavailable && !settled) return { state: "unavailable", detail: unavailable.detail };
  return busy ? { state: "ok", detail: null, busy } : { state: "ok", detail: null };
}

/** What a site said about a player isn't asked for again for this long (ms). */
const KEEP_MS = 30 * 60_000;

export interface WatchOptions {
  /** Told how the site fared each time it was really asked. */
  onStatus: (s: SourceStatus) => void;
  keepMs?: number;
  now?: () => number;
}

/**
 * A site as the app uses it. It reports how the site fared, and remembers what the site said for a while: a player who
 * is looked up again because *another* site missed them costs this one no request. Only the missed are asked again.
 */
export class WatchedSource<T> implements PlayerSource<T> {
  private readonly known = new Map<string, { answer: PlayerAnswer<T>; until: number }>();

  constructor(private readonly site: string, private readonly inner: PlayerSource<T>, private readonly o: WatchOptions) {}

  get enabled(): boolean {
    return this.inner.enabled;
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<T>> {
    const now = this.o.now ?? Date.now;
    const out = new Map<string, PlayerAnswer<T>>();
    for (const [id, k] of this.known) if (k.until <= now()) this.known.delete(id);
    const unknown = steamIds.filter((id) => {
      const k = this.known.get(id);
      if (k) out.set(id, k.answer);
      return !k;
    });
    if (unknown.length === 0) return out;

    // An adapter that throws or forgets a player breaks its promise; the lobby must not pay for that bug.
    let answers: PlayerAnswers<T> = new Map();
    let broken = missed("broken", "нет ответа");
    try {
      answers = await this.inner.lookup(unknown);
    } catch (e) {
      broken = missed("broken", errorText(e));
    }
    const asked = unknown.map((id): [string, PlayerAnswer<T>] => [id, answers.get(id) ?? broken]);
    const until = now() + (this.o.keepMs ?? KEEP_MS);
    for (const [id, answer] of asked) {
      out.set(id, answer);
      if (isSettled(answer)) this.known.set(id, { answer, until });
    }
    const status = statusOf(asked.map(([, answer]) => answer));
    if (status.state !== "ok") warn(this.site, `${status.state}:`, status.detail);
    this.o.onStatus(status);
    return out;
  }
}

/** A site asked about a few players at a time, for lookups that must leave it room for others. The rest are "busy": asked again later. */
export class SparingSource<T> implements PlayerSource<T> {
  private asked: number[] = [];

  constructor(private readonly source: PlayerSource<T>, private readonly players: number, private readonly perMs: number, private readonly now: () => number = Date.now) {}

  get enabled(): boolean {
    return this.source.enabled;
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<T>> {
    const now = this.now();
    this.asked = this.asked.filter((t) => now - t < this.perMs);
    const some = steamIds.slice(0, Math.max(0, this.players - this.asked.length));
    this.asked.push(...some.map(() => now));
    const answers = new Map(some.length ? await this.source.lookup(some) : []);
    for (const id of steamIds) if (!answers.has(id)) answers.set(id, missed("busy", "asked about others first"));
    return answers;
  }
}
