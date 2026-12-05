import assert from "node:assert/strict";
import { logoutAndRedirect } from "../src/lib/logout-client";

async function main() {
  const originalFetch = globalThis.fetch;
  let destination = "";
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { replace: (url: string) => { destination = url; } } } });
  try {
    let endpoint = "";
    globalThis.fetch = (async (input, init) => {
      endpoint = String(input);
      assert.equal(init?.method, "POST");
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    await logoutAndRedirect("/api/auth/logout");
    assert.equal(endpoint, "/api/auth/logout");
    assert.equal(destination, "/connexion?deconnexion=1");
    destination = "";
    globalThis.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch;
    await assert.rejects(logoutAndRedirect("/api/auth/superadmin/logout"));
    assert.equal(destination, "");
    globalThis.fetch = (async () => { throw new Error("réseau"); }) as typeof fetch;
    await assert.rejects(logoutAndRedirect("/api/auth/logout"));
    assert.equal(destination, "");
    console.log("Déconnexion : OK");
  } finally {
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(globalThis, "window");
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
