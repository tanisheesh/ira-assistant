import { redisExec } from "./store";

/** Upper bound on SCAN round-trips; only a runaway cursor ever gets near it. */
const MAX_SCAN_PAGES = 5_000;

/**
 * Non-blocking `SCAN` over auth keys. Redis only guarantees a full pass once the cursor returns
 * to 0 (`COUNT` is a hint), so an unfinished pass throws instead of returning a partial list:
 * callers that wipe, evict or migrate keys must never act on half the keyspace.
 */
export async function scanAuthKeys(pattern: string): Promise<string[]> {
  const matchedKeys: string[] = [];
  let cursor = "0";
  for (let page = 0; page < MAX_SCAN_PAGES; page++) {
    const scanRes = await redisExec<[string, string[]]>([
      "SCAN",
      cursor,
      "MATCH",
      pattern,
      "COUNT",
      200,
    ]);
    if (!Array.isArray(scanRes) || scanRes.length < 2 || !Array.isArray(scanRes[1])) {
      throw new Error("Auth key SCAN returned a malformed page");
    }
    matchedKeys.push(...scanRes[1]);
    cursor = String(scanRes[0] ?? "0");
    if (cursor === "0") return matchedKeys;
  }
  throw new Error(`Auth key SCAN did not finish within ${MAX_SCAN_PAGES} pages`);
}

export async function deleteAuthKeys(keys: string[]) {
  for (let i = 0; i < keys.length; i += 50) {
    await redisExec(["DEL", ...keys.slice(i, i + 50)]);
  }
}
