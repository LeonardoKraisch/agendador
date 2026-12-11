import { notFound } from "next/navigation";
import { Chat } from "../../components/chat.tsx";
import { isLang, ui } from "../../content/ui.ts";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = ui[lang];
  return (
    <main className="page">
      <header className="intro">
        <div className="intro-top">
          <h1>Agendador</h1>
          <a className="lang" href={t.other.href} hrefLang={t.other.lang}>{t.other.label}</a>
        </div>
        <p>{t.intro}</p>
        <p className="demo-note">{t.note}</p>
      </header>
      <Chat demos={t.demos} t={t.chat} />
    </main>
  );
}
