import type { SaveSellerDisclosureCommand, SellerDisclosureState } from "@niho-experience/experience-store";

export type PendingSellerCommand = {
  /** Frozen wire bytes. Unknown-result retries must reuse these bytes and commandId. */
  readonly serializedBody: string;
};

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: JsonObject, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const instant = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function parseSellerMutationResponse(value: unknown): SellerDisclosureState | null {
  if (!isObject(value) || !exactKeys(value, ["disclosure"]) || !isObject(value.disclosure)) return null;
  const disclosure = value.disclosure;
  if (!exactKeys(disclosure, [
    "version", "method", "sellerKind", "sellerDisplayName", "representativeName", "publicAddress", "publicPhone",
    "publicEmail", "externalUrl", "consentVersion", "consentedAtUtc", "withdrawnAtUtc",
  ])) return null;
  if (!Number.isSafeInteger(disclosure.version) || Number(disclosure.version) < 1
    || disclosure.method !== "NATIVE"
    || (disclosure.sellerKind !== "PERSON" && disclosure.sellerKind !== "BUSINESS")
    || typeof disclosure.sellerDisplayName !== "string" || disclosure.sellerDisplayName.length < 1
    || typeof disclosure.consentVersion !== "string" || disclosure.consentVersion.length < 1
    || !instant(disclosure.consentedAtUtc)
    || typeof disclosure.publicAddress !== "string" || disclosure.publicAddress.length < 1
    || typeof disclosure.publicPhone !== "string" || disclosure.publicPhone.length < 1
    || typeof disclosure.publicEmail !== "string" || disclosure.publicEmail.length < 1
    || disclosure.externalUrl !== null || disclosure.withdrawnAtUtc !== null
    || (disclosure.sellerKind === "BUSINESS" ? typeof disclosure.representativeName !== "string" || disclosure.representativeName.length < 1 : disclosure.representativeName !== null)) return null;

  return disclosure as SellerDisclosureState;
}

export function beginSellerCommand(
  existing: PendingSellerCommand | null,
  bodyWithoutCommandId: Omit<SaveSellerDisclosureCommand, "commandId">,
  createCommandId: () => string,
): { readonly command: PendingSellerCommand; readonly created: boolean } {
  if (existing) return { command: existing, created: false };
  return {
    command: { serializedBody: JSON.stringify({ commandId: createCommandId(), ...bodyWithoutCommandId }) },
    created: true,
  };
}

export type SellerCommandOutcome =
  | { readonly kind: "CONFIRMED"; readonly disclosure: SellerDisclosureState }
  | { readonly kind: "AUTH_REJECTED" }
  | { readonly kind: "REJECTED" }
  | { readonly kind: "UNKNOWN" };

export function sellerCommandOutcome(
  status: number,
  value: unknown,
): SellerCommandOutcome {
  if (status === 200) {
    const disclosure = parseSellerMutationResponse(value);
    return disclosure ? { kind: "CONFIRMED", disclosure } : { kind: "UNKNOWN" };
  }
  if (status === 401 || status === 403) return { kind: "AUTH_REJECTED" };
  if (status === 400 || status === 409 || status === 413 || status === 422) return { kind: "REJECTED" };
  return { kind: "UNKNOWN" };
}

export function pendingSellerCommandAfter(
  command: PendingSellerCommand,
  outcome: SellerCommandOutcome,
): PendingSellerCommand | null {
  return outcome.kind === "UNKNOWN" ? command : null;
}
