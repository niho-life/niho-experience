import { config } from "@/lib/config";

/**
 * Whether the host screens may offer English translation (#912): the buttons, the "translate again" prompts and the public sentences that say it can be done.
 *
 * In http mode the server translates only while `EXPERIENCE_TRANSLATION_ENABLED` is on (turning it on without its key stops the server at start-up),
 * so the flag alone tells whether a translation can be made. Where it is off, `anthropicTranslator()` is null and every translation route answers 503: the screens
 * must not offer what cannot be done, and must not say it can. The English fields stay, to be written by hand. Mock mode (development and the browser tests)
 * keeps the screens as they are. The flag and the key are not touched here, and the key's value never leaves the server.
 */
export function translationAvailable(settings: { readonly apiMode: string; readonly translationEnabled: boolean } = config): boolean {
  return settings.apiMode !== "http" || settings.translationEnabled === true;
}
