/**
 * De onde pode vir uma chamada ao chat.
 * - "same": o próprio site do Agendador (sessão em cookie httpOnly).
 * - "partner": uma origem da lista PORTFOLIO_ORIGINS, que embute a demo. Lá o cookie seria
 *   de terceiros (bloqueado pelos navegadores), então a sessão vai num cabeçalho, com o
 *   mesmo valor assinado. Sem cookie, não há credencial implícita e CSRF não se aplica.
 * - null: qualquer outra origem é recusada.
 */
export type OriginKind = "same" | "partner" | null;

export function classifyOrigin(origin: string | null, host: string | null, partners: string[]): OriginKind {
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (host && url.host === host) return "same";
  // Comparação exata da origem (esquema + host + porta), sem curingas.
  return partners.includes(url.origin) ? "partner" : null;
}

export const SESSION_HEADER = "x-agendador-session";

export function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": `content-type, ${SESSION_HEADER}`,
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}
