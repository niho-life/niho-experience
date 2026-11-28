export {};

declare global {
  interface Window {
    mountHostPublication: (adminDraftCreate?: boolean, host?: "list" | "create", owner?: boolean, embedEnabled?: boolean) => void;
  }
}
