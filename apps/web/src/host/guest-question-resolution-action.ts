"use server";

import { revalidatePath } from "next/cache";
import { nihoIdOrNull } from "@/lib/host/providers";
import { HOST_INVALID_INPUT_TEXT } from "./errors";
import { resolveGuestQuestion } from "./guest-questions-server";
import type { HostActionResult } from "./payout";
import type { HostThread } from "./types";
import { HOST_MESSAGES_PATH } from "@/lib/host/routes";

export async function resolveGuestQuestionThread(input: {
  providerId: string;
  threadId: string;
  lastGuestMessageId: string;
}): Promise<HostActionResult<{ thread: HostThread; changed: boolean }>> {
  const providerId = nihoIdOrNull(input?.providerId);
  if (!providerId || !input?.threadId || !input.lastGuestMessageId) {
    return { ok: false, message: HOST_INVALID_INPUT_TEXT };
  }
  const result = await resolveGuestQuestion(providerId, input.threadId, input.lastGuestMessageId);
  if (result.ok) revalidatePath(HOST_MESSAGES_PATH);
  return result;
}
