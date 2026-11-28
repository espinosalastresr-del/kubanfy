import { NextRequest, NextResponse } from "next/server";

const DEFAULT_API_BASE = "https://kubanfy-api-staging.globumlatinmusic.workers.dev";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const payload: unknown = await request.json().catch(() => null);
  const trackId =
    payload && typeof payload === "object" && "track_id" in payload
      ? (payload as { track_id?: unknown }).track_id
      : null;

  if (typeof trackId !== "string" || !UUID_PATTERN.test(trackId)) {
    return NextResponse.json({ error: "Identificador de canción no válido." }, { status: 400 });
  }

  const base = (process.env.KUBANFY_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
  try {
    const upstream = await fetch(base + "/v1/music/preview", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ track_id: trackId }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || body === null) {
      return NextResponse.json(
        { error: "No se pudo preparar la reproducción." },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "No se pudo conectar con el servicio de reproducción." },
      { status: 503 },
    );
  }
}
