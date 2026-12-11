import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleIncoming } from "../../../application/handle-incoming.ts";
import { MAX_INPUT_CHARS } from "../../../core/conversation.ts";
import { getDeps, log } from "../../../server/container.ts";
import { env, webBusinessIds } from "../../../server/env.ts";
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

export async function POST(req: NextRequest) {
  const e = env();

  // CSRF: só aceita chamadas vindas desta mesma origem.
  const origin = req.headers.get("origin");
  if (!origin || new URL(origin).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "unsupported_media_type" }, { status: 415 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const { businessId, messageId, text, trace } = parsed.data;
  if (!webBusinessIds(e).includes(businessId)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const deps = getDeps();

  // Limite por IP, antes de qualquer trabalho pesado.
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown";
  const minute = new Date(Math.floor(Date.now() / 60000) * 60000);
  if (!(await deps.store.hit(`ip:${ip}`, minute, IP_LIMIT_PER_MINUTE))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let sessionId = await readSession(req.cookies.get(SESSION_COOKIE)?.value, e.SESSION_SECRET);
  let setCookie: string | undefined;
  if (!sessionId) {
    const s = await newSession(e.SESSION_SECRET);
    sessionId = s.id;
    setCookie = s.cookie;
  }

  const result = await handleIncoming(
    { businessId, channel: "web", externalUserId: sessionId, messageId, text, trace },
    deps,
  );

  const res =
    result.kind === "reply"
      ? NextResponse.json(trace ? { messages: result.messages, trace: result.trace } : { messages: result.messages })
      : result.kind === "duplicate"
        ? NextResponse.json({ messages: [] })
        : NextResponse.json({ error: "not_found" }, { status: 404 });

  if (setCookie) {
    res.cookies.set(SESSION_COOKIE, setCookie, {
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
