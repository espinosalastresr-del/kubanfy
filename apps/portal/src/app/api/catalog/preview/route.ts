import { NextRequest, NextResponse } from "next/server";

const DEFAULT_API_BASE = "https://kubanfy-api-staging.globumlatinmusic.workers.dev";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDER_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const payload: unknown = await request.json().catch(() => null);
  const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const trackId = record.track_id;
  const provider = record.provider;
  const providerTrackId = record.provider_track_id;

  const hasCatalogTrack = typeof trackId === "string" && UUID_PATTERN.test(trackId);
  const hasProviderTrack =
    typeof provider === "string" &&
    PROVIDER_PATTERN.test(provider) &&
    typeof providerTrackId === "string" &&
    providerTrackId.trim().length > 0 &&
    providerTrackId.length <= 255;

  if (!hasCatalogTrack && !hasProviderTrack) {
    return NextResponse.json({ error: "Identificador de canción no válido." }, { status: 400 });
  }

  const base = (process.env.KUBANFY_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
  const body = hasCatalogTrack
    ? { track_id: trackId }
    : { provider, provider_track_id: providerTrackId };

  try {
    const upstream = await fetch(base + "/v1/music/preview", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const responseBody = await upstream.json().catch(() => null);
    if (!upstream.ok || responseBody === null) {
      return NextResponse.json(
        { error: "No se pudo preparar la reproducción." },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(responseBody, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "No se pudo conectar con el servicio de reproducción." },
      { status: 503 },
    );
  }
}
