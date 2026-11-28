import { NextRequest, NextResponse } from "next/server";

const DEFAULT_API_BASE = "https://kubanfy-api-staging.globumlatinmusic.workers.dev";
const PROVIDER_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const payload: unknown = await request.json().catch(() => null);
  const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const provider = record.provider;
  const providerTrackId = record.provider_track_id;

  if (
    typeof provider !== "string" ||
    !PROVIDER_PATTERN.test(provider) ||
    typeof providerTrackId !== "string" ||
    providerTrackId.trim().length === 0 ||
    providerTrackId.length > 255
  ) {
    return NextResponse.json({ error: "Identificador de vista previa no válido." }, { status: 400 });
  }

  const base = (process.env.KUBANFY_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
  try {
    const upstream = await fetch(base + "/v1/music/preview", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ provider, provider_track_id: providerTrackId }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const responseBody = await upstream.json().catch(() => null);
    if (!upstream.ok || responseBody === null) {
      return NextResponse.json(
        { error: "No se pudo preparar la vista previa." },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(responseBody, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "No se pudo conectar con el servicio de vistas previas." },
      { status: 503 },
    );
  }
}
