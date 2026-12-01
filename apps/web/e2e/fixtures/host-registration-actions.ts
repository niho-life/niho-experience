// The server action the registration form's 「もう一度送る」 calls, stubbed for the browser-only harness (the real one is a server module).
export async function requestNotificationAddress() {
  return { ok: false as const, message: "synthetic" };
}
