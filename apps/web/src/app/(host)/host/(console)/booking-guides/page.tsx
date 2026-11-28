import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HOST_EXPERIENCES_PATH, withProvider } from "@/lib/host/routes";

export const metadata: Metadata = { title: "体験" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function HostBookingGuidesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const providerId = Array.isArray(query.providerId) ? query.providerId[0] : query.providerId;
  redirect(withProvider(HOST_EXPERIENCES_PATH, providerId));
}
