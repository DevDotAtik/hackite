# Architectural & Technical Decisions

## 1. Separate WebSocket Relay Process (`relay/server.mjs`)
- **Decision**: Run AirLink's WebSocket relay as a standalone Node.js process (`relay/server.mjs`) rather than inside Next.js API routes.
- **Rationale**: Serverless/Next.js App Router runtimes (e.g., Vercel) do not support persistent long-lived WebSocket servers or `cloudflared` child processes. Local development auto-starts the relay via `src/instrumentation.ts` unless `AIRLINK_AUTO_START=false` or `VERCEL=1`.

## 2. Baked + Bootstrap Discovery for Android Companion
- **Decision**: Bake relay/bootstrap URLs into `android-companion/airlink-build.properties` at APK build time (`POST /api/device-link/apk`) while exposing an unauthenticated `GET /api/device-link/bootstrap` endpoint.
- **Rationale**: Quick Cloudflare Tunnel URLs and LAN IPs change across restarts; the APK can rediscover the live `recommendedWsUrl` and `publicWsUrl` at runtime via `/api/device-link/bootstrap`.

## 3. Single-Admin HMAC Cookie Auth
- **Decision**: Use an HMAC-SHA256 signed HTTP-only cookie (`hackite_admin_session`) validated in `src/lib/auth/adminAuth.ts` instead of a multi-user database auth system.
- **Rationale**: Keeps the workbench lightweight and deployable without requiring a user table, while protecting `/app/*` and admin API routes.

## 4. Client-First Public OSINT + Bounded Server Proxies
- **Decision**: Execute public-CORS OSINT/network lookups directly from the browser (`src/lib/api/publicSources.ts`) with `sessionStorage` caching, and reserve Next.js API routes for operations requiring server sockets/CORS bypass/SSRF controls (`/api/route-discovery`, `/api/temp-mail`, `/api/device-link/*`).
- **Rationale**: Minimizes server load and avoids proxying public DNS/RDAP/GeoIP traffic unnecessarily.
