# KubanFy 2 — Dashboard web

Dashboard responsive (web/PWA), desplegable como Worker independiente en Cloudflare. No sustituye ni sobrescribe `kubanfy-web-staging` ni `kubanfy-auth-web`.

## Integraciones

- **Autenticación y perfil:** `kubanfy-auth-v2`, mediante la cookie HttpOnly de sesión y `GET /api/v1/auth/me`. El Worker de auth agrega el origen del portal a CORS usando `PORTAL_ORIGIN`.
- **Descubrimiento:** `GET /v1/discovery/home?country=XX`, consultado desde Route Handlers del portal.
- **Búsqueda:** `GET /v1/music/search?q=...`, consultado desde Route Handlers del portal.
- **Vistas previas:** `POST /v1/music/preview` usando exclusivamente `provider` + `provider_track_id`; el audio se carga en un elemento `audio` y el reproductor muestra el progreso real. No se usa `track_id` en esta ruta porque el backend actual puede devolver una URL firmada de descarga completa en calidad baja. La vista previa oficial se probó en staging con el resultado de búsqueda actual y devolvió `available: false`; hasta que un proveedor habilite previews, el Dashboard mostrará esa indisponibilidad y no recurrirá a la descarga completa.
- **Preferencias locales:** país de contenido, favoritos y actividad reciente se guardan en el navegador y se identifican expresamente como datos locales.

## Variables

Copia `.env.example` a `.env.local` para desarrollo. `KUBANFY_API_BASE_URL` es una variable solo de servidor; no debe renombrarse a `NEXT_PUBLIC_*`.

- `KUBANFY_API_BASE_URL`: API de música (por defecto, staging).
- `NEXT_PUBLIC_AUTH_API_URL`: Worker de autenticación.
- `NEXT_PUBLIC_AUTH_WEB_URL`: interfaz web de inicio de sesión.

## Desarrollo y validación

```bash
npm install
npm run dev
npm run typecheck
npm run lint
npm run build:cloudflare
npm run preview
```

El build de Cloudflare usa OpenNext y Wrangler. El workflow `.github/workflows/portal-ci.yml` ejecuta typecheck, ESLint y build para Workers en cada PR/push relevante. **No despliega automáticamente** el Dashboard.

## Despliegue

El Worker configurado se llama `kubanfy-portal-staging`. El despliegue debe realizarse de forma deliberada después de validar el preview y configurar las variables de entorno en Cloudflare Workers Builds o en el entorno de ejecución. No apuntar este proyecto al Worker `kubanfy-web-staging`, que ya sirve otro frontend.

## Límites conocidos de integración

El login actual de auth-v2 usa cookie HttpOnly; el API de biblioteca/música privada utiliza Bearer Token. Son contratos de autenticación distintos. Por eso esta versión no presenta favoritos locales como sincronizados con la cuenta ni inventa el estado Premium. La sincronización de biblioteca y entitlements requiere un puente de identidad backend diseñado y probado; no se debe resolver guardando tokens sensibles en localStorage.
