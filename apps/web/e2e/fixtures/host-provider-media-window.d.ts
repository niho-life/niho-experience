declare global {
  interface Window {
    mountHostProviderMedia: (providerId: string, providerKind?: "PERSON" | "BUSINESS") => void;
  }
}

export {};
