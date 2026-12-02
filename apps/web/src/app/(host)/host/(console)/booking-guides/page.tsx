import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HOST_EXPERIENCES_PATH } from "@/lib/host/routes";

export const metadata: Metadata = { title: "体験" };

/** An old address: 体験, for the host the console keeps chosen (#964; an old `?providerId=` was taken into it on the way). */
export default function HostBookingGuidesPage() {
  redirect(HOST_EXPERIENCES_PATH);
}
