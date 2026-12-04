import { put } from "@vercel/blob";

export const runtime = "nodejs";

const MAX_EXPORT_BYTES = 3_500_000;

type HistoryExport = {
  text: string;
  json: string;
  title?: string;
  handCount: number;
};

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Cross-site history exports are not allowed." }, { status: 403 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_EXPORT_BYTES) {
    return Response.json({ error: "This tournament export is too large to save (maximum 3.5 MB)." }, { status: 413 });
  }

  let body: HistoryExport;
  try {
    body = (await request.json()) as HistoryExport;
  } catch {
    return Response.json({ error: "Invalid export data." }, { status: 400 });
  }

  if (
    typeof body.text !== "string" ||
    typeof body.json !== "string" ||
    !Number.isInteger(body.handCount) ||
    body.handCount < 1
  ) {
    return Response.json({ error: "The export is missing required hand-history data." }, { status: 400 });
  }

  const size = new TextEncoder().encode(JSON.stringify(body)).byteLength;
  if (size > MAX_EXPORT_BYTES) {
    return Response.json({ error: "This tournament export is too large to save (maximum 3.5 MB)." }, { status: 413 });
  }

  const id = crypto.randomUUID().replaceAll("-", "");
  const record = {
    id,
    title: typeof body.title === "string" ? body.title.slice(0, 120) : "Poker session",
    handCount: body.handCount,
    exportedAt: new Date().toISOString(),
    text: body.text,
    json: body.json,
  };

  try {
    await put(`history/${id}.json`, JSON.stringify(record), {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/json; charset=utf-8",
      cacheControlMaxAge: 31536000,
    });
  } catch (error) {
    console.error("Failed to save tournament history", error);
    return Response.json(
      { error: "Could not save the history. Check that a Vercel Blob store is connected to this project." },
      { status: 503 },
    );
  }

  return Response.json({ id, url: `/history/${id}` });
}
