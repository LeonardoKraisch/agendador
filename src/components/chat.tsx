"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Option = { label: string; value: string };
type Line = { from: "bot" | "user"; text: string; options?: Option[] };
type Demo = { id: string; name: string; hint: string };

export function Chat({ demos }: { demos: Demo[] }) {
  const [businessId, setBusinessId] = useState(demos[0]!.id);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const send = useCallback(
    async (text: string, opts: { silent?: boolean } = {}) => {
      if (!text.trim() || busy) return;
      setBusy(true);
      if (!opts.silent) setLines((l) => [...l, { from: "user", text }]);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ businessId, messageId: crypto.randomUUID(), text }),
        });
        if (res.status === 429) {
          setLines((l) => [...l, { from: "bot", text: "Muitas mensagens. Aguarde um minuto." }]);
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { messages: { text: string; options?: Option[] }[] };
        setLines((l) => [...l, ...data.messages.map((m) => ({ from: "bot" as const, ...m }))]);
      } catch {
        setLines((l) => [...l, { from: "bot", text: "Não consegui falar com o servidor. Tente de novo." }]);
      } finally {
        setBusy(false);
      }
    },
    [busy, businessId],
  );

  // Ao trocar de negócio, começa uma conversa nova.
  useEffect(() => {
    setLines([]);
    void send("/start", { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), [lines]);

  const last = lines.at(-1);
  const demo = demos.find((d) => d.id === businessId)!;

  return (
    <section className="chat" aria-label="Chat de agendamento">
      <div className="tabs" role="tablist" aria-label="Negócio de exemplo">
        {demos.map((d) => (
          <button
            key={d.id}
            role="tab"
            aria-selected={d.id === businessId}
            className={d.id === businessId ? "tab active" : "tab"}
            onClick={() => setBusinessId(d.id)}
            disabled={busy}
          >
            {d.name}
          </button>
        ))}
      </div>

      <div className="log" aria-live="polite">
        {lines.map((line, i) => (
          <div key={i} className={`bubble ${line.from}`}>
            {line.text}
          </div>
        ))}
        {busy && <div className="bubble bot typing">digitando…</div>}
        <div ref={endRef} />
      </div>

      {last?.from === "bot" && last.options?.length ? (
        <div className="options">
          {last.options.map((o) => (
            <button key={o.value} onClick={() => send(o.value)} disabled={busy}>
              {o.label}
            </button>
          ))}
        </div>
      ) : null}

      <form
        className="composer"
        onSubmit={(ev) => {
          ev.preventDefault();
          const t = draft;
          setDraft("");
          void send(t);
        }}
      >
        <label htmlFor="msg" className="sr-only">
          Mensagem
        </label>
        <input
          id="msg"
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          placeholder={demo.hint}
          maxLength={500}
          autoComplete="off"
        />
        <button type="submit" disabled={busy || !draft.trim()}>
          Enviar
        </button>
      </form>
    </section>
  );
}
