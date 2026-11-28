import type { Metadata } from "next";
import { CommandCenter } from "@/components/features/command-center";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default function HomePage() {
  return <CommandCenter />;
}
