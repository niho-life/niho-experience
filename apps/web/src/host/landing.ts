import type { HostProviderRole } from "@/lib/host/providers";
import { HOST_BOOKINGS_PATH, HOST_CALENDAR_PATH, HOST_EXPERIENCES_PATH, HOST_MENU_PATH } from "@/lib/host/routes";

/** The stable landing decision shared by /host/home and its tests. */
export function hostInitialPath(input: {
  readonly kind: "MEMBER" | "OPERATOR" | "NONE";
  readonly role?: HostProviderRole | null;
  readonly hasPublishedExperience?: boolean | null;
}): string {
  if (input.kind === "NONE") return HOST_MENU_PATH;
  if (input.kind === "OPERATOR") return HOST_CALENDAR_PATH;
  if (input.role === "EDITOR") return HOST_EXPERIENCES_PATH;
  if (input.role === "OWNER") return input.hasPublishedExperience === false ? HOST_EXPERIENCES_PATH : HOST_BOOKINGS_PATH;
  return HOST_BOOKINGS_PATH;
}
