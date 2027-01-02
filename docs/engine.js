// Copy this file to base44/shared/engine.js in the Base44 app. Only server functions may import it, never a page.
// It needs two secrets in the app's Secrets page: ENGINE_URL (https://...) and ENGINE_SECRET (the same value the engine has).
const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hmac = async (secret, text) => {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
};
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const seconds = () => Math.floor(Date.now() / 1000);

/** The pass a signed-in customer's browser sends to the engine. `user` must come from base44.auth.me(), never from the page. */
export const makePass = async (secret, user) => {
  const part = (x) => b64url(enc.encode(JSON.stringify(x)));
  const text = `${part({ alg: "HS256", typ: "JWT" })}.${part({ aud: "engine", sub: user.id, email: user.email, iat: seconds(), exp: seconds() + 15 * 60 })}`;
  return `${text}.${b64url(await hmac(secret, text))}`;
};

/** Calls a private route. Throws when the engine is down or refuses, so that the caller can answer Stripe with an error and Stripe tries again. */
export const callEngine = async (url, secret, route, data) => {
  const body = JSON.stringify(data), t = seconds();
  const signature = `t=${t},v1=${hex(await hmac(secret, `private.${route}.${t}.${body}`))}`;
  const r = await fetch(url + route, { method: "POST", body, headers: { "content-type": "application/json", "x-engine-signature": signature }, signal: AbortSignal.timeout(20_000) });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(answer.message ?? `The engine answered ${r.status}`), { status: r.status, code: answer.code });
  return answer;
};

/** Checks a message from the engine. Give it the untouched text of the request. Returns the message, or null when it is forged or older than 5 minutes. */
export const readEvent = async (secret, body, header) => {
  const [, t, v1] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? "") ?? [];
  if (!t || Math.abs(seconds() - Number(t)) > 300) return null;
  const want = hex(await hmac(secret, `event.${t}.${body}`));
  let different = 0;
  for (let i = 0; i < want.length; i++) different |= want.charCodeAt(i) ^ v1.charCodeAt(i);
  return different ? null : JSON.parse(body);
};
