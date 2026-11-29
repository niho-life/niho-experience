import "server-only";
import { StoreAccessDeniedError, StoreValidationError, type HostActor } from "@niho-experience/experience-store";
import { providerStandaloneTranslationSettings } from "@/lib/experience/store-server";
import type { HostProvider } from "@/lib/host/providers";
import { loadHostProviders, isHostMock, readHostSession } from "@/lib/host/server";
import { accessTokenUsable } from "@/lib/host/session";
import { HOST_INVALID_INPUT_TEXT, HOST_SESSION_ENDED_TEXT } from "./errors";

export type StandaloneTranslationSettingsLoad =
  | { readonly status: "live"; readonly enabled: boolean }
  | { readonly status: "forbidden" | "unavailable" | "error" };

export type StandaloneTranslationSaveResult =
  | { readonly ok: true; readonly enabled: boolean }
  | { readonly ok: false; readonly message: string };

const OWNER_ONLY_TEXT = "この設定はオーナーだけが変更できます。";
const SAVE_FAILED_TEXT = "設定を保存できませんでした。時間をおいて、もう一度お試しください。";
const mockSettings = new Map<string, boolean>();

function ownerActor(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">): HostActor {
  if (provider.memberRole !== "OWNER") throw new Error("A current provider owner is required.");
  return { providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: "OWNER" };
}

/** The settings index and direct route read only the selected provider's current OWNER setting. */
export async function loadStandaloneTranslationSetting(
  provider: Pick<HostProvider, "id" | "actorId" | "memberRole">,
): Promise<StandaloneTranslationSettingsLoad> {
  if (provider.memberRole !== "OWNER") return { status: "forbidden" };
  if (isHostMock()) return { status: "live", enabled: mockSettings.get(provider.id) ?? false };
  const settings = providerStandaloneTranslationSettings();
  if (!settings) return { status: "unavailable" };
  try {
    return { status: "live", ...(await settings.get(ownerActor(provider))) };
  } catch (error) {
    return error instanceof StoreAccessDeniedError ? { status: "forbidden" } : { status: "error" };
  }
}

/** Saves the switch only after fresh session/provider checks; the store repeats the OWNER check transactionally. */
export async function saveStandaloneTranslationSetting(input: { providerId: unknown; enabled: unknown }): Promise<StandaloneTranslationSaveResult> {
  if (typeof input?.providerId !== "string" || input.providerId.length < 1 || input.providerId.length > 256 || typeof input.enabled !== "boolean") {
    return { ok: false, message: HOST_INVALID_INPUT_TEXT };
  }
  let session: Awaited<ReturnType<typeof readHostSession>>;
  try { session = await readHostSession(); }
  catch { return { ok: false, message: SAVE_FAILED_TEXT }; }
  if (!session || !accessTokenUsable(session, Date.now())) return { ok: false, message: HOST_SESSION_ENDED_TEXT };

  const identity = await loadHostProviders();
  if (identity.status !== "ok") return { ok: false, message: identity.status === "error" ? SAVE_FAILED_TEXT : HOST_SESSION_ENDED_TEXT };
  const provider = identity.providers.find((entry) => entry.id === input.providerId);
  if (provider?.memberRole !== "OWNER") return { ok: false, message: OWNER_ONLY_TEXT };

  if (isHostMock()) {
    mockSettings.set(provider.id, input.enabled);
    return { ok: true, enabled: input.enabled };
  }
  const settings = providerStandaloneTranslationSettings();
  if (!settings) return { ok: false, message: SAVE_FAILED_TEXT };
  try {
    const updated = await settings.update(ownerActor(provider), input.enabled);
    return { ok: true, ...updated };
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { ok: false, message: OWNER_ONLY_TEXT };
    if (error instanceof StoreValidationError) return { ok: false, message: HOST_INVALID_INPUT_TEXT };
    return { ok: false, message: SAVE_FAILED_TEXT };
  }
}
