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
    return new Response(result.stream, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      },
    });
  } catch {
    return Response.json({ error: "History not found." }, { status: 404 });
  }
}
