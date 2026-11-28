import { NextRequest, NextResponse } from "next/server";

const DEFAULT_API_BASE = "https://kubanfy-api-staging.globumlatinmusic.workers.dev";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get("q") || "").trim();
  if (!query || query.length > 120) {
    return NextResponse.json({ error: "La búsqueda debe contener entre 1 y 120 caracteres." }, { status: 400 });
  }

  const base = (process.env.KUBANFY_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
  const params = new URLSearchParams({ q: query, limit: "20" });
  try {
    const upstream = await fetch(base + "/v1/music/search?" + params.toString(), {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || body === null) {
      return NextResponse.json(
        { error: "No se pudo completar la búsqueda en el catálogo." },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "La búsqueda no está disponible por el momento. Inténtalo de nuevo." },
      { status: 503 },
    );
  }
}
