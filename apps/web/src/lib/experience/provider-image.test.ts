import { describe, expect, it } from "vitest";
import { providerImageFor } from "./provider-image";

const photo = { url: "/photo" };
const logo = { url: "/logo" };

describe("the host's one image (#835)", () => {
  it("shows a business's logo first, then its photo", () => {
    expect(providerImageFor({ providerPhoto: photo, businessLogo: logo }, "BUSINESS")).toBe(logo);
    expect(providerImageFor({ providerPhoto: photo, businessLogo: null }, "BUSINESS")).toBe(photo);
  });

  it("shows a person's photo first, then the logo", () => {
    expect(providerImageFor({ providerPhoto: photo, businessLogo: logo }, "PERSON")).toBe(photo);
    expect(providerImageFor({ providerPhoto: null, businessLogo: logo }, "PERSON")).toBe(logo);
  });

  it("treats an unknown kind like a business: the logo, else the photo", () => {
    expect(providerImageFor({ providerPhoto: photo, businessLogo: logo }, null)).toBe(logo);
    expect(providerImageFor({ providerPhoto: photo, businessLogo: undefined }, undefined)).toBe(photo);
  });

  it("is null when there is no image", () => {
    expect(providerImageFor({ providerPhoto: null, businessLogo: null }, "PERSON")).toBeNull();
  });
});
