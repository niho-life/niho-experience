export {};

declare global {
  interface Window {
    mountHostSidePanel: (persistent?: boolean) => void;
  }
}
