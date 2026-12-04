import { get } from "@vercel/blob";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!/^[a-f0-9]{32}$/.test(id)) {
    return Response.json({ error: "History not found." }, { status: 404 });
  }

  try {
    const result = await get(`history/${id}.json`, { access: "public" });
    if (!result || result.statusCode !== 200) {
      return Response.json({ error: "History not found." }, { status: 404 });
    }
    const record = await new Response(result.stream).json() as { text?: string; json?: string };
    const format = new URL(_request.url).searchParams.get("format");
    if (format === "text") {
      return new Response(record.text ?? "", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="mempoker-history-${id}.txt"`,
          "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
        },
      });
    }
    return new Response(record.json ?? "{}", {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="mempoker-history-${id}.json"`,
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      },
    });
  } catch {
    return Response.json({ error: "History not found." }, { status: 404 });
  }
}
