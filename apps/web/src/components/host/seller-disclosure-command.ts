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

/**
 * 409 (#868): another change was saved first. The latest becomes what the next save is made against, and what the person typed is laid over it
 * field by field, never the whole draft: a field they did not touch takes the latest value (so another person's change to it is not written over with
 * the old one: the public 特定商取引法の表示); a field only they touched keeps their input; a field both changed to different values is a conflict, shown
 * with the value now in force so the person chooses.
 * `base` is what the person started from, `mine` what is typed now, `theirs` the latest.
 */
export function mergeSellerDraft<T extends Record<string, string>>(base: T, mine: T, theirs: T): { draft: T; conflicts: (keyof T)[]; changedByOthers: (keyof T)[] } {
  const draft = { ...theirs };
  const conflicts: (keyof T)[] = [];
  const changedByOthers: (keyof T)[] = [];
  for (const key of Object.keys(base) as (keyof T)[]) {
    const touched = mine[key] !== base[key];
    const changedElsewhere = theirs[key] !== base[key];
    if (changedElsewhere && !touched) changedByOthers.push(key);
    if (!touched) continue; // the latest value stands
    draft[key] = mine[key];
    if (changedElsewhere && theirs[key] !== mine[key]) conflicts.push(key);
  }
  return { draft, conflicts, changedByOthers };
}

/**
 * What the person is told after a 409 that was a difference of versions. Only true things: the input is "kept" because it is (the screen shows it),
 * the fields others changed are named, and a conflict asks for a choice. `first`: the entry was being made for the first time and someone registered one meanwhile.
 */
export function sellerConflictMessage(input: { first: boolean; changedByOthers: readonly string[]; conflicts: readonly string[] }): string {
  const opening = input.first ? "別の人が先にこの表示を登録しました。" : "別の人が先に変えたため、最新の内容を読み込みました。";
  if (input.conflicts.length > 0) {
    return `${opening}入力は残しています。${input.conflicts.join("、")}は、別の人も変えています。どちらにするか選んでから、保存してください。`;
  }
  const others = input.changedByOthers.length > 0 ? `別の人が変えた項目（${input.changedByOthers.join("、")}）は、いまの値になっています。` : "";
  return `${opening}あなたが入力した項目は残しています。${others}内容を確かめて、もう一度保存してください。`;
}
