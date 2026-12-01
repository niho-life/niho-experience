import { redirect } from "next/navigation";
import { config } from "@/lib/config";
import { HOST_START_PATH } from "@/lib/host/routes";
import { hostIntroPath } from "@/lib/host/intro-path";

/** Existing links go through the current entry before requiring a host session. */
export function GET() {
  redirect(config.hostSelfRegistrationEnabled ? HOST_START_PATH : hostIntroPath());
}
