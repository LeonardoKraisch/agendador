import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleIncoming } from "../../../application/handle-incoming.ts";
import { MAX_INPUT_CHARS } from "../../../core/conversation.ts";
import { getDeps, log } from "../../../server/container.ts";
import { env, portfolioOrigins, webBusinessIds } from "../../../server/env.ts";
import { classifyOrigin, corsHeaders, SESSION_HEADER } from "../../../server/origin.ts";
import { newSession, readSession, SESSION_COOKIE } from "../../../server/web-session.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  businessId: z.string().max(64),
  messageId: z.string().uuid(),
  text: z.string().min(1).max(MAX_INPUT_CHARS * 2), // o núcleo recusa acima do limite com mensagem amigável
  /** Demonstração: devolve também o rastro da decisão. Só os negócios de exemplo existem aqui. */
  trace: z.boolean().optional(),
});

const IP_LIMIT_PER_MINUTE = 60;

/** Pré-voo do navegador para a demo embutida em sites parceiros. */
export function OPTIONS(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (classifyOrigin(origin, req.headers.get("host"), portfolioOrigins(env())) !== "partner") {
    return new NextResponse(null, { status: 403 });
  }
  return new NextResponse(null, { status: 204, headers: corsHeaders(origin!) });
}

export async function POST(req: NextRequest) {
  const e = env();

  // Só o próprio site ou um parceiro da lista; qualquer outra origem é recusada.
  const origin = req.headers.get("origin");
  const kind = classifyOrigin(origin, req.headers.get("host"), portfolioOrigins(e));
  if (!kind) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const cors = kind === "partner" ? corsHeaders(origin!) : {};
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: cors });

  if (!req.headers.get("content-type")?.includes("application/json")) {
    return reply({ error: "unsupported_media_type" }, 415);
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: "bad_request" }, 400);
  const { businessId, messageId, text, trace } = parsed.data;
  if (!webBusinessIds(e).includes(businessId)) {
    return reply({ error: "not_found" }, 404);
  }

  const deps = getDeps();

  // Limite por IP, antes de qualquer trabalho pesado.
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown";
  const minute = new Date(Math.floor(Date.now() / 60000) * 60000);
  if (!(await deps.store.hit(`ip:${ip}`, minute, IP_LIMIT_PER_MINUTE))) {
    return reply({ error: "rate_limited" }, 429);
  }

  // Mesmo valor assinado nos dois casos: cookie no próprio site, cabeçalho no parceiro.
  const presented = kind === "same" ? req.cookies.get(SESSION_COOKIE)?.value : (req.headers.get(SESSION_HEADER) ?? undefined);
  let sessionId = await readSession(presented, e.SESSION_SECRET);
  let issued: string | undefined;
  if (!sessionId) {
    const s = await newSession(e.SESSION_SECRET);
    sessionId = s.id;
    issued = s.cookie;
  }

  const result = await handleIncoming(
    { businessId, channel: "web", externalUserId: sessionId, messageId, text, trace },
    deps,
  );

  const body =
    result.kind === "reply"
      ? { messages: result.messages, ...(trace ? { trace: result.trace } : {}) }
      : result.kind === "duplicate"
        ? { messages: [] }
        : null;
  if (!body) {
    log("chat_non_reply", { kind: result.kind });
    return reply({ error: "not_found" }, 404);
  }
  // Parceiro: a sessão nova volta no corpo e o cliente a guarda em memória.
  const res = reply(kind === "partner" && issued ? { ...body, session: issued } : body);
  if (kind === "same" && issued) {
    res.cookies.set(SESSION_COOKIE, issued, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/chat",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  if (result.kind !== "reply") log("chat_non_reply", { kind: result.kind });
  return res;
}
