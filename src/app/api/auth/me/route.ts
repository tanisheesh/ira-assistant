import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/auth";
import { getAssistantName, getOwnerName } from "@/lib/mentions";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({
      authenticated: false,
      assistantName: getAssistantName(),
      ownerName: getOwnerName(),
    });
  }

  return NextResponse.json({
    authenticated: true,
    email: session.email,
    assistantName: getAssistantName(),
    ownerName: getOwnerName(),
  });
}
