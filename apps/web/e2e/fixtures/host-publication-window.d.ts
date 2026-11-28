export {};

declare global {
  interface Window {
    mountHostPublication: (adminDraftCreate?: boolean, host?: "list" | "create" | "members", owner?: boolean, embedEnabled?: boolean) => void;
  }
}
