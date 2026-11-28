import { NextRequest, NextResponse } from "next/server";

const DEFAULT_API_BASE = "https://kubanfy-api-staging.globumlatinmusic.workers.dev";
const ALLOWED_COUNTRIES = new Set(["CU", "US", "ES", "PR", "MX"]);

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const country = (request.nextUrl.searchParams.get("country") || "CU").toUpperCase();
  if (!ALLOWED_COUNTRIES.has(country)) {
    return NextResponse.json({ error: "País de contenido no válido." }, { status: 400 });
  }

  const base = (process.env.KUBANFY_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
  try {
    const upstream = await fetch(base + "/v1/discovery/home?country=" + country, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || body === null) {
      return NextResponse.json(
        { error: "El catálogo no está disponible temporalmente." },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "No se pudo conectar con el catálogo. Comprueba tu conexión e inténtalo de nuevo." },
      { status: 503 },
    );
  }
}
