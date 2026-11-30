export const EXPERIENCE_PRESENTATION_IDENTITY = Object.freeze({
  schemaVersion: 2,
  renderer: "niho-experience-presentation/v1",
  sourceCommit: "0b6f1d77c1496282eae8cab1eabf516f5b8a0da7",
  tgzSha256: "c4d4d066f767c525d2d1b8455f8b9b9793d1ce6610997f9c41a7a01fc3c65bd6",
  copy: { schemaVersion: 2, keyCount: 341, sha256: "588bb731b435c3358591386d018532d12fd8c9496f47060c2a261ef31583ca77" },
  legacyCopy: { schemaVersion: 1, keyCount: 239, sha256: "d7360b29fc9b486d203a81d322f338fcc9cf8b5bc0d2c1126fd2fad184d70da7" },
  // style/copy/assets follow this repo's package (a test pins them to the manifest); sourceCommit and tgzSha256 name the tgz NIHO reviewed and pinned.
  style: { id: "niho-experience-presentation/v1/scoped-css", sha256: "6590fad94b93b8a06637bd7ebed30b94a1a9b7c0f925586aa0c40336b3394872" },
  assets: { schemaVersion: 1, sha256: "2ba41a362cbd003319506f1b53ae6b910205304adbd000aab49fca4dce55d7fa" },
} as const);

export type PresentationProvenance = Readonly<{
  schemaVersion: 1;
  renderingMode: "authored" | "code-default";
  presentation: typeof EXPERIENCE_PRESENTATION_IDENTITY | null;
}>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, required: readonly string[]) => {
  const keys = Object.keys(value);
  return keys.length === required.length && required.every((key) => keys.includes(key));
};
const same = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (!isObject(left) || !isObject(right)) return false;
  const leftKeys = Object.keys(left).sort(), rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && same(left[key], right[key]));
};

export function parsePresentationProvenance(value: unknown): PresentationProvenance {
  if (!isObject(value) || !exactKeys(value, ["schemaVersion", "renderingMode", "presentation"]) || value.schemaVersion !== 1) throw new Error("Invalid presentation provenance");
  if (value.renderingMode === "authored" && value.presentation === null) return { schemaVersion: 1, renderingMode: "authored", presentation: null };
  if (value.renderingMode === "code-default" && same(value.presentation, EXPERIENCE_PRESENTATION_IDENTITY)) return { schemaVersion: 1, renderingMode: "code-default", presentation: EXPERIENCE_PRESENTATION_IDENTITY };
  throw new Error("Unknown presentation identity");
}
