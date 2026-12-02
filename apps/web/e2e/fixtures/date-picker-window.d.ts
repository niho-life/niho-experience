export {};

declare global {
  interface Window {
    mountDatePicker: (locale: "en" | "ja", options?: { date?: string }) => void;
  }
}
