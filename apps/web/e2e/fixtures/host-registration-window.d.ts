export {};

interface RegistrationProps {
  accountName: string;
  nihoDisplayName: string | null;
  nihoNotificationEmail: string | null;
  termsVersion: string;
  mode: "niho" | "account";
  quitHref: string;
  subject: string;
}

declare global {
  interface Window {
    /** The server's markup of the registration form (what the page sends before the browser takes it over). */
    renderRegistration: (props: RegistrationProps) => string;
    /** The browser takes over the markup in #root, as Next does on load (hydration). */
    hydrateRegistration: (props: RegistrationProps) => void;
  }
}
