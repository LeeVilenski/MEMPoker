import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get } from "@vercel/blob";

export const metadata: Metadata = {
  title: "Saved hand history | MEMPoker",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SavedHistory = {
  id: string;
  title: string;
  handCount: number;
  exportedAt: string;
  text: string;
  json: string;
};

export default async function HistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[a-f0-9]{32}$/.test(id)) notFound();

  let history: SavedHistory;
  try {
    const result = await get(`history/${id}.json`, { access: "public" });
    if (!result || result.statusCode !== 200) notFound();
    history = await new Response(result.stream).json() as SavedHistory;
  } catch {
    notFound();
  }

  const sections = history.text.split(/(?=^=== Hand #)/m);
  const introduction = sections.shift() ?? "";

  return (
    <main className="wrap history-page">
      <header className="top">
        <div>
          <h1>MEMPoker</h1>
          <span className="muted">Saved hand history</span>
        </div>
        <Link className="small history-back" href="/">Back to the table</Link>
      </header>
      <section className="panel history-summary">
        <div>
          <h2>{history.title || "Poker session"}</h2>
          <p className="muted">
            {history.handCount} hands · Saved {new Date(history.exportedAt).toLocaleString("en-GB")}
          </p>
        </div>
        <div className="row">
          <a className="small" href={`/api/history/${id}`} download={`mempoker-history-${id}.json`}>Download JSON</a>
          <a className="small" href={`/api/history/${id}?format=text`}>Download text</a>
        </div>
      </section>
      <section className="panel history-document">
        <h2>Complete hand history</h2>
        <pre className="history-intro">{introduction}</pre>
        <div className="history-hands">
          {sections.map((hand, index) => {
            const heading = hand.match(/^=== (.+) ===/m)?.[1] ?? `Hand ${index + 1}`;
            return (
              <details className="history-hand" key={index}>
                <summary>{heading}</summary>
                <pre>{hand.replace(/^=== .+ ===\\n?/, "")}</pre>
              </details>
            );
          })}
        </div>
      </section>
      <p className="muted tiny history-footnote">
        This is an unlisted page. Anyone with this link can view the saved tournament history.
      </p>
    </main>
  );
}
