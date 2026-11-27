"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Option = { label: string; value: string };
/** `chosen` guarda o valor clicado, para destacar a escolha depois que as opções ficam inativas. */
type Line = { from: "bot" | "user"; text: string; options?: Option[]; chosen?: string };
type Demo = { id: string; name: string; hint: string };

export function Chat({ demos }: { demos: Demo[] }) {
  const [businessId, setBusinessId] = useState(demos[0]!.id);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Ref em vez de estado: o guarda precisa ver o valor atual, não o do último render.
  const inFlight = useRef(0);

  const send = useCallback(
    async (
      text: string,
      opts: { silent?: boolean; signal?: AbortSignal; force?: boolean; display?: string } = {},
    ) => {
      if (!text.trim() || (inFlight.current && !opts.force)) return;
      const seq = ++inFlight.current;
      setBusy(true);
      if (!opts.silent) setLines((l) => [...l, { from: "user", text: opts.display ?? text }]);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ businessId, messageId: crypto.randomUUID(), text }),
          signal: opts.signal,
        });
        if (res.status === 429) {
          setLines((l) => [...l, { from: "bot", text: "Muitas mensagens. Aguarde um minuto." }]);
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { messages: { text: string; options?: Option[] }[] };
        if (opts.signal?.aborted) return;
        setLines((l) => [...l, ...data.messages.map((m) => ({ from: "bot" as const, ...m }))]);
      } catch (err) {
        if (opts.signal?.aborted || (err as Error).name === "AbortError") return;
        setLines((l) => [...l, { from: "bot", text: "Não consegui falar com o servidor. Tente de novo." }]);
      } finally {
        // Só a requisição mais recente libera a interface.
        if (seq === inFlight.current) {
          inFlight.current = 0;
          setBusy(false);
        }
      }
    },
    [businessId],
  );

  // Ao trocar de negócio, começa uma conversa nova.
  // Abortar na limpeza evita boas-vindas duplicadas (o React roda efeitos duas vezes em dev).
  useEffect(() => {
    setLines([]);
    const ctrl = new AbortController();
    void send("/start", { silent: true, signal: ctrl.signal, force: true });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  // Corpo com chaves: scrollIntoView pode devolver uma Promise, e o efeito só pode devolver função.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines]);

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
        {lines.map((line, i) => {
          // Só a última mensagem aceita clique; as anteriores ficam como histórico.
          const active = i === lines.length - 1 && !busy;
          return (
            <div key={i} className={`msg ${line.from}`}>
              <div className={`bubble ${line.from}`}>{line.text}</div>
              {line.options?.length ? (
                <div className="choices" role="group" aria-label="Opções">
                  {line.options.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      className={line.chosen === o.value ? "choice chosen" : "choice"}
                      aria-pressed={line.chosen === o.value}
                      disabled={!active}
                      onClick={() => {
                        setLines((l) => l.map((x, j) => (j === i ? { ...x, chosen: o.value } : x)));
                        void send(o.value, { display: o.label });
                      }}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        {busy && <div className="bubble bot typing">digitando…</div>}
        <div ref={endRef} />
      </div>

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
