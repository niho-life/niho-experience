/**
 * The one image a host shows (#835): a business or shop shows its logo, else its photo; a person shows their photo, else the
 * logo; an unknown kind shows the logo, else the photo. The page and the English and Japanese cards all use this.
 * No imports, so a client component can use it too.
 */
export type ProviderImageKind = "PERSON" | "BUSINESS" | null | undefined;

export function providerImageFor<T>(media: { readonly providerPhoto: T | null | undefined; readonly businessLogo: T | null | undefined }, kind: ProviderImageKind): T | null {
  const photo = media.providerPhoto ?? null;
  const logo = media.businessLogo ?? null;
  return kind === "PERSON" ? photo ?? logo : logo ?? photo;
}
