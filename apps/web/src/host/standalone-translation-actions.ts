"use server";

import { translateRoomsEnabled } from "@/lib/host/translate-rooms-server";
import { saveStandaloneTranslationSetting as saveSetting } from "./standalone-translation-settings-server";
import type { StandaloneTranslationSaveResult } from "./standalone-translation-settings-server";

export async function saveStandaloneTranslationSetting(input: { providerId: unknown; enabled: unknown }): Promise<StandaloneTranslationSaveResult> {
  if (!translateRoomsEnabled()) return { ok: false, message: "この環境では予約なしの通訳を利用できません。" };
  return saveSetting(input);
}
