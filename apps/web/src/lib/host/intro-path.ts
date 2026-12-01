import { config } from "@/lib/config";
import { HOST_INTRO_PATH, HOST_JA_INTRO_PATH } from "./routes";

/**
 * Where the host screens send a person who is not signed in, or who left (#889): the host introduction. The host screens are Japanese, so it is the
 * Japanese page when the Japanese site is open (`EXPERIENCE_JAPANESE_SITE_ENABLED`, http mode), else the English `/host`: a closed `/ja/host` is a dead end.
 */
export function hostIntroPath(): string {
  return config.japaneseSiteEnabled ? HOST_JA_INTRO_PATH : HOST_INTRO_PATH;
}
