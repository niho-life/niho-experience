import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { config } from "@/lib/config";
import { HOST_START_PATH } from "@/lib/host/routes";

export const metadata: Metadata = { title: "ホストの登録" };

/** Existing links use the current registration entry when it is available. */
export default function HostRegisterPage() {
  if (config.hostSelfRegistrationEnabled) redirect(HOST_START_PATH);
  return <HostRegisterPrompt title="ホストの登録" />;
}
