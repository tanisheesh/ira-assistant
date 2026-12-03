import { z } from "zod";

/**
 * JSON request body generated from the same Zod schema the route validates with, so the spec
 * can't drift from the code (limits, enums and required fields come straight from Zod).
 */
export function jsonRequestBody(schema: z.ZodType, required = true) {
  const jsonSchema = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  delete jsonSchema.$schema;
  return { required, content: { "application/json": { schema: jsonSchema } } };
}

export function jsonResponse(description: string, schema: Record<string, unknown>) {
  return { description, content: { "application/json": { schema } } };
}

/** Error envelope: routes answer `{ ok: false, error }` (auth routes use `message`). */
export function errorResponse(description: string) {
  return jsonResponse(description, { $ref: "#/components/schemas/ErrorResponse" });
}

export const ERROR_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean", const: false },
    error: { type: "string" },
    message: { type: "string" },
  },
  required: ["ok"],
} as const;

export const OK_RESPONSE_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: true,
} as const;

export const RATE_LIMITED = errorResponse(
  "Rate limited; retry after the number of seconds in the Retry-After header"
);
export const UNAUTHORIZED = errorResponse("Unauthorized");
export const BAD_REQUEST = errorResponse("Validation failed or body over 64 KB");
export const SERVER_ERROR = errorResponse("Unexpected server error (details are logged only)");
