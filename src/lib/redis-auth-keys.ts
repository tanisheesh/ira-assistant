import { redisExec } from "./store";

/** Non-blocking `SCAN` over auth keys (bounded to 100 pages). */
export async function scanAuthKeys(pattern: string): Promise<string[]> {
  const matchedKeys: string[] = [];
  let cursor = "0";
  let guard = 0;
  do {
    const scanRes = await redisExec<[string, string[]]>([
      "SCAN",
      cursor,
      "MATCH",
      pattern,
      "COUNT",
      200,
    ]);
    if (!Array.isArray(scanRes) || scanRes.length < 2) break;
    cursor = String(scanRes[0] ?? "0");
    if (Array.isArray(scanRes[1])) matchedKeys.push(...scanRes[1]);
    guard++;
  } while (cursor !== "0" && guard < 100);
  return matchedKeys;
}

export async function deleteAuthKeys(keys: string[]) {
  for (let i = 0; i < keys.length; i += 50) {
    await redisExec(["DEL", ...keys.slice(i, i + 50)]);
  }
}
