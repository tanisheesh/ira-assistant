import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { OPENAPI_SPEC } from "@/lib/openapi/spec";

const API_DIR = path.join(process.cwd(), "src", "app", "api");
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** Every `src/app/api/**\/route.ts` as `{ path: "/api/...", methods: ["get", ...] }`. */
function collectRoutes(dir: string): Array<{ path: string; methods: string[] }> {
  const routes: Array<{ path: string; methods: string[] }> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      routes.push(...collectRoutes(full));
      continue;
    }
    if (entry.name !== "route.ts") continue;
    const source = readFileSync(full, "utf-8");
    const methods = HTTP_METHODS.filter((m) =>
      new RegExp(String.raw`export\s+(async\s+)?function\s+${m}\b`).test(source)
    ).map((m) => m.toLowerCase());
    const rel = path.relative(API_DIR, path.dirname(full)).split(path.sep).join("/");
    routes.push({ path: `/api/${rel}`, methods });
  }
  return routes;
}

const paths = OPENAPI_SPEC.paths as Record<string, Record<string, { responses?: object }>>;

describe("OpenAPI spec stays in sync with src/app/api", () => {
  const routes = collectRoutes(API_DIR);

  it("finds the API route handlers", () => {
    expect(routes.length).toBeGreaterThanOrEqual(10);
  });

  it("documents every exported route method", () => {
    const missing = routes.flatMap((r) =>
      r.methods.filter((m) => !paths[r.path]?.[m]).map((m) => `${m.toUpperCase()} ${r.path}`)
    );
    expect(missing).toEqual([]);
  });

  it("documents no method that the code does not export", () => {
    const byPath = new Map(routes.map((r) => [r.path, r.methods]));
    const extra = Object.entries(paths).flatMap(([p, ops]) =>
      Object.keys(ops)
        .filter((m) => !byPath.get(p)?.includes(m))
        .map((m) => `${m.toUpperCase()} ${p}`)
    );
    expect(extra).toEqual([]);
  });

  it("gives every operation a 2xx response", () => {
    for (const ops of Object.values(paths)) {
      for (const op of Object.values(ops)) {
        expect(Object.keys(op.responses ?? {}).some((code) => code.startsWith("2"))).toBe(true);
      }
    }
  });

  it("generates request bodies from the Zod validators", () => {
    const webhook = paths["/api/webhook"].post as {
      requestBody: { content: { "application/json": { schema: Record<string, unknown> } } };
    };
    const schema = webhook.requestBody.content["application/json"].schema as {
      required: string[];
      properties: Record<string, { maxLength?: number }>;
    };
    expect(schema.required).toEqual(expect.arrayContaining(["chatId", "text"]));
    expect(schema.properties.text.maxLength).toBe(16_000);
    expect(schema).not.toHaveProperty("$schema");
    expect(JSON.stringify(OPENAPI_SPEC)).not.toContain('"secret"');
  });
});
