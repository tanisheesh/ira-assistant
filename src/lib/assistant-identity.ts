/** Assistant and owner display names (env-configurable). */

export function getAssistantName(): string {
  return process.env.ASSISTANT_NAME || "Ira";
}

export function getOwnerName(): string {
  return process.env.OWNER_NAME || "Tanish";
}
