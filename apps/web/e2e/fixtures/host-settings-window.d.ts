export {};

declare global {
  interface Window {
    mountHostGuard: (fingerprint: string) => void;
    mountHostProfile: (editable: boolean, kind: "PERSON" | "BUSINESS") => void;
    mountHostTeam: (providerId: string, invitationsEnabled?: boolean) => void;
  }
}
