/**
 * Minimal Lua scripts executed via Upstash `EVAL`. They intentionally use ONLY
 * GET/SET/DEL/HGET/HSET/HDEL/EXPIRE — never cjson (which corrupts `[]` into `{}`) —
 * so all JSON merging happens in TypeScript and Redis only performs compare-and-swap.
 */

export const CAS_NIL = "__ira_nil__";
export const CAS_DEL = "__ira_del__";
export const CAS_KEEP = "__ira_keep__";

/**
 * All-or-nothing multi-key compare-and-swap.
 * ARGV[1] = S (number of string keys = KEYS[1..S]), then S pairs of (expected, next).
 * Optional KEYS[S+1] = hash key, followed by H then H triples of (field, expected, next).
 * Returns 1 when every expected value matched and all writes applied, otherwise 0.
 */
export const CAS_SCRIPT = `local s = tonumber(ARGV[1])
local idx = 2
for i = 1, s do
  local c = redis.call('GET', KEYS[i])
  local e = ARGV[idx]
  if not ((c == false and e == '${CAS_NIL}') or c == e) then return 0 end
  idx = idx + 2
end
local h = KEYS[s + 1]
local hf = 0
local hstart = idx
if h then
  hf = tonumber(ARGV[idx])
  local j = idx + 1
  for i = 1, hf do
    local c = redis.call('HGET', h, ARGV[j])
    local e = ARGV[j + 1]
    if not ((c == false and e == '${CAS_NIL}') or c == e) then return 0 end
    j = j + 3
  end
end
idx = 2
for i = 1, s do
  local n = ARGV[idx + 1]
  if n == '${CAS_DEL}' then redis.call('DEL', KEYS[i]) elseif n ~= '${CAS_KEEP}' then redis.call('SET', KEYS[i], n) end
  idx = idx + 2
end
if h then
  local j = hstart + 1
  for i = 1, hf do
    local f = ARGV[j]
    local n = ARGV[j + 2]
    if n == '${CAS_DEL}' then redis.call('HDEL', h, f) elseif n ~= '${CAS_KEEP}' then redis.call('HSET', h, f, n) end
    j = j + 3
  end
end
return 1`;

/** Renews the lock TTL only when owned by ARGV[1]; acquires it when free. Returns 1/0. */
export const LOCK_RENEW_SCRIPT = `local c = redis.call('GET', KEYS[1])
if c == ARGV[1] then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
  return 1
end
if c == false then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]))
  return 1
end
return 0`;

/** Deletes the lock only when owned by ARGV[1]. Returns 1/0. */
export const LOCK_RELEASE_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
return 0`;
