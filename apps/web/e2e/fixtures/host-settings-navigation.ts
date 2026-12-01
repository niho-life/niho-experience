export function useRouter() {
  return { refresh() {} };
}

// HostSharedPhoto (the photo dialog's share offer) reads the address.
export function usePathname() {
  return "/host/profile";
}

export function useSearchParams() {
  return new URLSearchParams();
}
