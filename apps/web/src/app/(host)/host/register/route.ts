import { redirect } from "next/navigation";
import { config } from "@/lib/config";
import { HOST_INTRO_PATH, HOST_START_PATH } from "@/lib/host/routes";

/** Existing links go through the current entry before requiring a host session. */
export function GET() {
  redirect(config.hostSelfRegistrationEnabled ? HOST_START_PATH : HOST_INTRO_PATH);
}
