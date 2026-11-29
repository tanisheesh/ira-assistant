import { CAS_DEL, CAS_KEEP, CAS_NIL, CAS_SCRIPT } from "./lua-scripts";
import { primeL1Cache, redisExec, RedisCommandError } from "./redis-core";

/** Sentinel results returned by a CAS mutator for a slot. */
export const KEEP = Symbol("cas-keep");
export const DELETE = Symbol("cas-delete");
export type CasNext = string | typeof KEEP | typeof DELETE;

export interface CasRequest {
  /** Plain string keys read & optionally rewritten. */
  keys: string[];
  /** Optional hash + fields read & optionally rewritten in the SAME atomic step. */
  hash?: { key: string; fields: string[] };
}

export interface CasSnapshot {
  keys: (string | null)[];
  hashFields: (string | null)[];
}

export interface CasPlan {
  keys: CasNext[];
  hashFields?: CasNext[];
}

const MAX_ATTEMPTS = 5;

function encodeNext(next: CasNext): string {
  if (next === KEEP) return CAS_KEEP;
  if (next === DELETE) return CAS_DEL;
  return next;
}

function sleepJitter(attempt: number): Promise<void> {
  const ms = 15 * (attempt + 1) + Math.floor(Math.random() * 40);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readSnapshot(req: CasRequest): Promise<CasSnapshot> {
  const [keyValues, hashValues] = await Promise.all([
    req.keys.length > 0
      ? redisExec<(string | null)[]>(["MGET", ...req.keys])
      : Promise.resolve([] as (string | null)[]),
    req.hash && req.hash.fields.length > 0
      ? redisExec<(string | null)[]>(["HMGET", req.hash.key, ...req.hash.fields])
      : Promise.resolve([] as (string | null)[]),
  ]);
  return { keys: keyValues || [], hashFields: hashValues || [] };
}

/**
 * Optimistic all-or-nothing read → mutate → compare-and-swap across several string keys
 * and hash fields. Retries with jitter when another process wrote in between, so
 * concurrent writers (Vercel + Render worker) never lose each other's updates.
 */
export async function casUpdate<R>(
  req: CasRequest,
  mutate: (snapshot: CasSnapshot) => { plan: CasPlan; result: R }
): Promise<R> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const snapshot = await readSnapshot(req);
    const { plan, result } = mutate(snapshot);

    const keyArgs: string[] = [];
    let anyWrite = false;
    req.keys.forEach((_, i) => {
      const next = plan.keys[i] ?? KEEP;
      if (next !== KEEP) anyWrite = true;
      keyArgs.push(snapshot.keys[i] ?? CAS_NIL, encodeNext(next));
    });

    const hashArgs: string[] = [];
    if (req.hash) {
      req.hash.fields.forEach((field, i) => {
        const next = plan.hashFields?.[i] ?? KEEP;
        if (next !== KEEP) anyWrite = true;
        hashArgs.push(field, snapshot.hashFields[i] ?? CAS_NIL, encodeNext(next));
      });
    }

    if (!anyWrite) return result;

    const allKeys = req.hash ? [...req.keys, req.hash.key] : req.keys;
    const argv = [
      String(req.keys.length),
      ...keyArgs,
      ...(req.hash ? [String(req.hash.fields.length), ...hashArgs] : []),
    ];
    const ok = await redisExec<number>(["EVAL", CAS_SCRIPT, allKeys.length, ...allKeys, ...argv]);
    if (ok === 1) return result;
    await sleepJitter(attempt);
  }
  throw new RedisCommandError("CAS update exceeded retry budget (persistent write contention)");
}

/**
 * Atomic JSON read-modify-write for a single key. Return `KEEP` from `mutate` to skip writing.
 */
export async function updateJsonKey<T>(
  key: string,
  fallback: T,
  mutate: (current: T) => T | typeof KEEP
): Promise<T> {
  const finalValue = await casUpdate<T>({ keys: [key] }, (snap) => {
    const raw = snap.keys[0];
    const current = raw ? (JSON.parse(raw) as T) : structuredClone(fallback);
    const next = mutate(current);
    if (next === KEEP) return { plan: { keys: [KEEP] }, result: current };
    return { plan: { keys: [JSON.stringify(next)] }, result: next };
  });
  primeL1Cache(key, finalValue);
  return finalValue;
}
