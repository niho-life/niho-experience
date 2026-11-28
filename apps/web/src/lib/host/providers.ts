/**
 * Experience host seller profiles joined to NIHO's current identity. NIHO Host
 * v1 does not return a provider directory. This file holds only the console's
 * rules for choosing and labelling local Experience memberships. Type-only
 * import: client components do not pull in the server-only NIHO client.
 */

/** NIHO ids are opaque url-safe tokens; same rule as offer ids in the api-client mock. */
export const NIHO_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function nihoIdOrNull(value: unknown): string | null {
  return typeof value === "string" && NIHO_ID_PATTERN.test(value) ? value : null;
}

/** A seller workspace for the signed-in host (server side only: includes NIHO lookup ids). */
export type HostProviderRole = "OWNER" | "EDITOR" | "VIEWER" | "COHOST";
export type HostProviderKind = "INDIVIDUAL" | "BUSINESS" | "SPOT";
export type HostProviderReviewStatus = "DRAFT" | "REQUESTED" | "APPROVED" | "SUSPENDED";
/** Current Experience membership plus the separately provisioned NIHO Connect lookup key. Server only. */
export type HostProvider = {
  readonly id: string;
  readonly displayName: string;
  readonly memberRole: HostProviderRole | null;
  /** Whether the provider has one active Experience membership, for wording only. */
  readonly singleMember?: boolean;
  readonly nihoUserId: string;
  readonly legacyProviderId: string;
  /** Legacy editor metadata is optional while E connects the Experience product API. */
  readonly kind?: HostProviderKind;
  readonly bio?: string;
  readonly sellerDisclosureUrl?: string | null;
  readonly reviewStatus?: HostProviderReviewStatus | null;
  readonly consentVersion?: string | null;
  readonly paymentReuseSourceSpotId?: string | null;
};
/** What the sidebar's and the phone menu's provider switch (client components) receive: the id for `?providerId=`, the name and the role. */
export type HostProviderChoice = Pick<HostProvider, "id" | "displayName" | "memberRole">;
export type HostConsoleChoice =
  | (HostProviderChoice & { readonly kind: "MEMBER" })
  | {
      readonly kind: "OPERATOR";
      readonly id: string;
      readonly displayName: string;
      readonly memberRole: null;
      /** The console screens a product operator has (the menu's paths); カレンダー alone when absent. */
      readonly screens?: readonly string[];
    };

const ROLE_LABELS: Record<HostProviderRole, string> = { OWNER: "オーナー", EDITOR: "編集者", VIEWER: "閲覧者", COHOST: "スタッフ" };

export function providerRoleLabel(role: HostProviderRole | null): string | null {
  return role ? ROLE_LABELS[role] : null;
}

/**
 * The providers the console can open. An id that cannot travel in
 * `?providerId=` or a blank name is left out rather than shown half-filled.
 */
export function usableProviders<T extends Pick<HostProvider, "id" | "displayName">>(providers: readonly T[]): T[] {
  return providers.filter((provider) => nihoIdOrNull(provider.id) !== null && provider.displayName.trim() !== "");
}

export function toProviderChoice({ id, displayName, memberRole }: HostProviderChoice): HostConsoleChoice {
  return { kind: "MEMBER", id, displayName: displayName.trim(), memberRole };
}

/** The writer currently accepts an account with at least one OWNER provider. */
export function hasOwnerMembership(providers: readonly HostConsoleChoice[]): boolean {
  return providers.some((provider) => provider.kind === "MEMBER" && provider.memberRole === "OWNER");
}

/** The provider to open: the one asked for if this account has it, else the first. */
export function selectProvider<T extends { id: string }>(providers: readonly T[], requestedId: string | null): { provider: T | null; requestedMissing: boolean } {
  const requested = requestedId ? providers.find((provider) => provider.id === requestedId) : undefined;
  return { provider: requested ?? providers[0] ?? null, requestedMissing: Boolean(requestedId) && !requested };
}

/**
 * 「ホストを追加」(#709, EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED): what 「あなたのアカウント」 offers. The count is only for what the
 * screen shows: whether one more host may be made is the store's (`owner-limit-reached`), asked again when the form is sent.
 * `hidden` without the flag; `limit` when the account already owns `limit` hosts; else `available`.
 */
export type AddHostState = "hidden" | "available" | "limit";

export function addHostState(providers: readonly Pick<HostProvider, "memberRole">[], options: { readonly enabled: boolean; readonly limit: number }): AddHostState {
  if (!options.enabled) return "hidden";
  const owned = providers.filter((provider) => provider.memberRole === "OWNER").length;
  return owned >= options.limit ? "limit" : "available";
}
