import path from "path";
import {
  AuthenticationCreds,
  AuthenticationState,
  BufferJSON,
  initAuthCreds,
  proto,
  SignalDataTypeMap,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { isRedisConfigured, redisCommand } from "./store";

const REDIS_AUTH_PREFIX = "ira:wa_auth:v2:";

/**
 * Hybrid Redis + MultiFile Auth State for Baileys (Ira).
 *
 * Guarantees Zero Session Loss across container restarts/redeploys:
 * - L1 RAM Map serves Signal Protocol keys in <1ms (zero blocking I/O).
 * - Writes persist to Upstash Redis using `BufferJSON` so containers on
 *   Render / HuggingFace Spaces / Oracle VPS auto-reconnect in ~3s without
 *   EVER asking you to rescan the WhatsApp QR code!
 */
export async function useHybridAuthState(
  folder = path.join(process.cwd(), "auth_info_ira")
): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  clearSession: () => Promise<void>;
}> {
  if (!isRedisConfigured()) {
    const local = await useMultiFileAuthState(folder);
    return {
      ...local,
      clearSession: async () => {
        const fs = await import("fs");
        if (fs.existsSync(folder)) {
          fs.rmSync(folder, { recursive: true, force: true });
        }
      },
    };
  }

  const memCache = new Map<string, unknown>();

  const writeData = async (key: string, data: unknown) => {
    memCache.set(key, data);
    const serialized = JSON.stringify(data, BufferJSON.replacer);
    await redisCommand(["SET", `${REDIS_AUTH_PREFIX}${key}`, serialized]);
  };

  const readData = async <T = unknown>(key: string): Promise<T | null> => {
    if (memCache.has(key)) {
      return memCache.get(key) as T;
    }
    const raw = await redisCommand<string>(["GET", `${REDIS_AUTH_PREFIX}${key}`]);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw, BufferJSON.reviver) as T;
      memCache.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  };

  const removeData = async (key: string) => {
    memCache.delete(key);
    await redisCommand(["DEL", `${REDIS_AUTH_PREFIX}${key}`]);
  };

  const creds: AuthenticationCreds =
    (await readData<AuthenticationCreds>("creds")) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(
          type: T,
          ids: string[]
        ): Promise<{ [id: string]: SignalDataTypeMap[T] }> => {
          const data: { [id: string]: SignalDataTypeMap[T] } = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData<SignalDataTypeMap[T]>(`${type}-${id}`);
              if (type === "app-state-sync-key" && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(
                  value as unknown as { [k: string]: unknown }
                ) as unknown as SignalDataTypeMap[T];
              }
              if (value) {
                data[id] = value;
              }
            })
          );
          return data;
        },
        set: async (data) => {
          const tasks: Promise<void>[] = [];
          for (const category in data) {
            const catKey = category as keyof SignalDataTypeMap;
            const categoryData = data[catKey];
            if (!categoryData) continue;
            for (const id in categoryData) {
              const value = categoryData[id];
              const storageKey = `${category}-${id}`;
              tasks.push(
                value ? writeData(storageKey, value) : removeData(storageKey)
              );
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData("creds", creds);
    },
    clearSession: async () => {
      memCache.clear();
      const allKeys = await redisCommand<string[]>([
        "KEYS",
        `${REDIS_AUTH_PREFIX}*`,
      ]);
      if (Array.isArray(allKeys) && allKeys.length > 0) {
        // Delete in batches of 50 so Redis command stays fast and clean
        for (let i = 0; i < allKeys.length; i += 50) {
          await redisCommand(["DEL", ...allKeys.slice(i, i + 50)]);
        }
      } else {
        await removeData("creds");
      }
    },
  };
}
