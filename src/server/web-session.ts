/**
 * Sessão anônima do chat web: um id aleatório num cookie assinado com HMAC.
 * Sem assinatura válida, o servidor ignora o cookie e cria outro; ninguém
 * consegue se passar por outro visitante adivinhando ou trocando o id.
 */
const encoder = new TextEncoder();

const b64url = (bytes: ArrayBuffer) =>
  Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sign(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const SESSION_COOKIE = "agendador_sid";
const ID_PATTERN = /^[0-9a-f-]{36}$/;

/** Devolve o id da sessão se o cookie for autêntico; senão, null. */
export async function readSession(cookieValue: string | undefined, secret: string): Promise<string | null> {
  if (!cookieValue) return null;
  const [id, sig] = cookieValue.split(".");
  if (!id || !sig || !ID_PATTERN.test(id)) return null;
  return safeEqual(sig, await sign(id, secret)) ? id : null;
}

export async function newSession(secret: string): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID();
  return { id, cookie: `${id}.${await sign(id, secret)}` };
}
