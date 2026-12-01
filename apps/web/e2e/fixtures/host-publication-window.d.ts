export {};

declare global {
  interface Window {
    mountHostPublication: (adminDraftCreate?: boolean, host?: "list" | "create" | "members" | "admin-list" | "admin", owner?: boolean, embedEnabled?: boolean) => void;
  }
}
