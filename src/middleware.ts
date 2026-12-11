import { type NextRequest, NextResponse } from "next/server";

/** "/" vai para /pt ou /en conforme o idioma do navegador. */
export function middleware(req: NextRequest) {
  const lang = /^\s*pt\b/i.test(req.headers.get("accept-language") ?? "") ? "pt" : "en";
  return NextResponse.redirect(new URL(`/${lang}`, req.url));
}

export const config = { matcher: ["/"] };
