import {
  CAS_DEL,
  CAS_KEEP,
  CAS_NIL,
  CAS_SCRIPT,
  LOCK_RELEASE_SCRIPT,
  LOCK_RENEW_SCRIPT,
} from "./lua-scripts";

/**
 * In-process emulation of the small Redis command subset Ira uses, so local dev and
 * unit tests exercise the exact same store code paths (including CAS scripts) as production.
 */

type StoredValue = { kind: "string"; value: string } | { kind: "hash"; value: Map<string, string> };

interface Entry {
  data: StoredValue;
  expiresAt?: number;
}

const db = new Map<string, Entry>();

function getEntry(key: string): Entry | undefined {
  const entry = db.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
    db.delete(key);
    return undefined;
  }
  return entry;
}

function getString(key: string): string | null {
  const entry = getEntry(key);
  if (!entry) return null;
  if (entry.data.kind !== "string")
    throw new Error("WRONGTYPE Operation against a key holding the wrong kind of value");
  return entry.data.value;
}

function getHash(key: string, create = false): Map<string, string> | null {
  const entry = getEntry(key);
  if (!entry) {
    if (!create) return null;
    const value = new Map<string, string>();
    db.set(key, { data: { kind: "hash", value } });
    return value;
  }
  if (entry.data.kind !== "hash")
    throw new Error("WRONGTYPE Operation against a key holding the wrong kind of value");
  return entry.data.value;
}

function setString(key: string, value: string, exSeconds?: number) {
  db.set(key, {
    data: { kind: "string", value },
    expiresAt: exSeconds !== undefined ? Date.now() + exSeconds * 1000 : undefined,
  });
}

function runCasScript(keys: string[], argv: string[]): number {
  const s = Number(argv[0]);
  const matches = (current: string | null, expected: string) =>
    (current === null && expected === CAS_NIL) || current === expected;

  let idx = 1;
  for (let i = 0; i < s; i++) {
    if (!matches(getString(keys[i]), argv[idx])) return 0;
    idx += 2;
  }
  const hashKey = keys[s];
  const hstart = idx;
  let hf = 0;
  if (hashKey) {
    hf = Number(argv[idx]);
    const hash = getHash(hashKey);
    let j = idx + 1;
    for (let i = 0; i < hf; i++) {
      if (!matches(hash?.get(argv[j]) ?? null, argv[j + 1])) return 0;
      j += 3;
    }
  }

  idx = 1;
  for (let i = 0; i < s; i++) {
    const next = argv[idx + 1];
    if (next === CAS_DEL) db.delete(keys[i]);
    else if (next !== CAS_KEEP) setString(keys[i], next);
    idx += 2;
  }
  if (hashKey) {
    let j = hstart + 1;
    for (let i = 0; i < hf; i++) {
      const field = argv[j];
      const next = argv[j + 2];
      if (next === CAS_DEL) getHash(hashKey)?.delete(field);
      else if (next !== CAS_KEEP) getHash(hashKey, true)?.set(field, next);
      j += 3;
    }
  }
  return 1;
}

function runEval(args: string[]): unknown {
  const [script, numKeysRaw, ...rest] = args;
  const numKeys = Number(numKeysRaw);
  const keys = rest.slice(0, numKeys);
  const argv = rest.slice(numKeys);

  if (script === CAS_SCRIPT) return runCasScript(keys, argv);
  if (script === LOCK_RENEW_SCRIPT) {
    const current = getString(keys[0]);
    if (current === argv[0] || current === null) {
      setString(keys[0], argv[0], Number(argv[1]));
      return 1;
    }
    return 0;
  }
  if (script === LOCK_RELEASE_SCRIPT) {
    if (getString(keys[0]) === argv[0]) {
      db.delete(keys[0]);
      return 1;
    }
    return 0;
  }
  throw new Error("Memory backend: unknown EVAL script");
}

/** Redis glob (`*`, `?`) → RegExp for SCAN MATCH. */
function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
}

/** Single-pass SCAN (cursor always returns "0"); supports MATCH. */
function scanKeys(args: string[]): [string, string[]] {
  const upper = args.map((a) => a.toUpperCase());
  const matchIdx = upper.indexOf("MATCH");
  const re = matchIdx !== -1 ? globToRegExp(args[matchIdx + 1]) : null;
  const keys = Array.from(db.keys()).filter((k) => getEntry(k) && (!re || re.test(k)));
  return ["0", keys];
}

/** Executes one Redis command against the in-memory store (same reply shapes as Upstash REST). */
export function execMemoryCommand(command: (string | number)[]): unknown {
  const [rawName, ...rawArgs] = command;
  const name = String(rawName).toUpperCase();
  const args = rawArgs.map(String);

  switch (name) {
    case "PING":
      return "PONG";
    case "GET":
      return getString(args[0]);
    case "SET": {
      const [key, value, ...opts] = args;
      const upper = opts.map((o) => o.toUpperCase());
      const exIdx = upper.indexOf("EX");
      const ex = exIdx !== -1 ? Number(opts[exIdx + 1]) : undefined;
      if (upper.includes("NX") && getEntry(key)) return null;
      setString(key, value, ex);
      return "OK";
    }
    case "DEL": {
      let removed = 0;
      for (const key of args) if (getEntry(key) && db.delete(key)) removed++;
      return removed;
    }
    case "MGET":
      return args.map((key) => getString(key));
    case "EXPIRE": {
      const entry = getEntry(args[0]);
      if (!entry) return 0;
      entry.expiresAt = Date.now() + Number(args[1]) * 1000;
      return 1;
    }
    case "INCR": {
      const current = Number(getString(args[0]) || 0) + 1;
      const entry = getEntry(args[0]);
      db.set(args[0], {
        data: { kind: "string", value: String(current) },
        expiresAt: entry?.expiresAt,
      });
      return current;
    }
    case "HGET":
      return getHash(args[0])?.get(args[1]) ?? null;
    case "HMGET": {
      const hash = getHash(args[0]);
      return args.slice(1).map((f) => hash?.get(f) ?? null);
    }
    case "HSET": {
      const hash = getHash(args[0], true)!;
      let added = 0;
      for (let i = 1; i + 1 < args.length; i += 2) {
        if (!hash.has(args[i])) added++;
        hash.set(args[i], args[i + 1]);
      }
      return added;
    }
    case "HDEL": {
      const hash = getHash(args[0]);
      let removed = 0;
      for (const f of args.slice(1)) if (hash?.delete(f)) removed++;
      return removed;
    }
    case "HGETALL": {
      const hash = getHash(args[0]);
      const out: string[] = [];
      for (const [k, v] of hash?.entries() || []) out.push(k, v);
      return out;
    }
    case "HLEN":
      return getHash(args[0])?.size ?? 0;
    case "SCAN":
      return scanKeys(args.slice(1));
    case "EVAL":
      return runEval(args);
    default:
      throw new Error(`Memory backend: unsupported command ${name}`);
  }
}

/** Test helper: wipes the in-memory store between test cases. */
export function resetMemoryBackendForTest() {
  db.clear();
}
