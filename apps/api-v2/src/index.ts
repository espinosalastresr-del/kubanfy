import { Container, getContainer } from "@cloudflare/containers";

interface Env {
  AUTH_CONTAINER: DurableObjectNamespace<KubanFyAuthContainer>;
  DATABASE_URL: string;
  CORS_ORIGINS?: string;
  PORTAL_ORIGIN?: string;
  TERMS_VERSION?: string;
}

export class KubanFyAuthContainer extends Container {
  defaultPort = 8000;
  sleepAfter = "10m";
  pingEndpoint = "localhost/health/live";

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    const corsOrigins = [env.CORS_ORIGINS, env.PORTAL_ORIGIN]
      .filter((origin): origin is string => Boolean(origin && origin.trim()))
      .join(",");
    this.envVars = {
      DATABASE_URL: env.DATABASE_URL,
      ENVIRONMENT: "production",
      COOKIE_SECURE: "true",
      COOKIE_SAMESITE: "none",
      TRUST_CLOUDFLARE_HEADERS: "true",
      CORS_ORIGINS: corsOrigins || "http://localhost:5173",
      TERMS_VERSION: env.TERMS_VERSION ?? "draft-pending-v1"
    };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.DATABASE_URL) {
      return new Response("Authentication service is not configured.", { status: 503 });
    }
    const container = getContainer(env.AUTH_CONTAINER, "kubanfy-auth-v2");
    const headers = new Headers(request.headers);
    headers.delete("CF-IPCountry");
    const country = request.cf?.country;
    if (typeof country === "string") headers.set("CF-IPCountry", country);
    return container.fetch(new Request(request, { headers }));
  }
};
