import type { Metadata } from "next";
import { cookies } from "next/headers";
import { CommandCenter } from "@/components/features/command-center";
import { resolveSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { pageOpenGraph } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  openGraph: pageOpenGraph("/"),
};

export default async function HomePage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await resolveSessionToken(token);

  return (
    <CommandCenter initialAuthenticated={Boolean(session)} initialEmail={session?.email ?? null} />
  );
}
