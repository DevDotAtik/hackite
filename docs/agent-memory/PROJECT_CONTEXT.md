# Project Context — Hack.I.T.E Workbench

## Overview
`hackite-workbench` (v2.4.0) is a Next.js 16 App Router + TypeScript cybersecurity workbench featuring OSINT, pentest, network, social-engineering lab, and utility tools, plus **AirLink** (a remote Android companion + WebSocket relay system).

## Architecture
- **Frontend & API (`src/`)**:
  - Next.js 16.5.0 (`reactStrictMode: true`, Turbopack root configured in `next.config.mjs`), React 19, Tailwind CSS v4, Framer Motion, Three.js.
  - `src/instrumentation.ts` runs `ensureRelayRunning()` on Node.js startup unless in build phase, `AIRLINK_AUTO_START === 'false'`, or `VERCEL === '1'`.
  - Routing & catalog: `src/routes/paths.ts` (`ROUTES`, `toolPath`, `toolIdFromPath`) and `src/config/tools.ts` (`CATEGORIES`, `TOOLS`).
  - Contexts: `WorkbenchContext` (`src/context/WorkbenchContext.tsx`) manages navigation, session check, `localStorage` favorites/activity/investigations/settings, and `Ctrl/Cmd+K` command palette. `AirLinkContext` (`src/context/AirLinkContext.tsx`) manages the singleton `DeviceLinkClient` WebSocket RPC lifecycle, relay/APK status, and device panels.
  - Live client integrations (`src/lib/api/publicSources.ts`) use public APIs (DoH, RDAP, Shodan InternetDB, ipwho.is, Globalping, MDN Observatory, HackerTarget, CertSpotter, HIBP k-anonymity, MITRE CVE, OSV) with `sessionStorage` caching.
  - Server-side tool APIs: `/api/route-discovery` (SSRF-guarded public target crawler using `src/lib/routeDiscovery/engine.js`) and `/api/temp-mail` (proxies `mailtm`, `guerrilla`, `maildrop`).
- **Authentication (`src/lib/auth/adminAuth.ts`)**:
  - Single-admin HMAC-SHA256 signed HTTP-only cookie (`hackite_admin_session`) enforced by `requireAdminApiAuth()` on protected API routes and `getServerAdminSession()` in `src/app/app/layout.tsx`.
- **AirLink Relay (`relay/server.mjs`)**:
  - HTTP + `ws` WebSocket server (`RELAY_VERSION = 1.2.0`, default port `8787`, `32 MiB` max payload).
  - Supports QR room pairing (`join_room`), `auto_enroll`, saved-device auth (`connect_saved`), 34 RPC methods, 11 device events, offline `sync_batch`, and optional `cloudflared` tunneling.
  - Deployable via `relay/Dockerfile` and `relay/render.yaml`.
- **MongoDB (`src/lib/db/mongodb.ts`)**:
  - Collections in `MONGODB_DB` (`airlink`): `devices`, `relay_state`, `clipboard_history`, `device_activity`, `messages`, `command_logs`, `screenshots`, `call_logs`, `contacts`, `voice_recordings`, `location_history`.
- **Android Companion (`android-companion/`)**:
  - Kotlin + Compose app (`com.hackite.airlink`, AGP 9.5.3, Kotlin 2.2.10, `minSdk` 26, `targetSdk` 35, `compileSdk` 36).
  - Built via Gradle (`POST /api/device-link/apk` writes `airlink-build.properties` and `airlink-build.meta.json`, runs `gradle assembleDebug`).
  - Uses `AirLinkService` (foreground service), `AirLinkBootReceiver`, `AirLinkBridgeEngine` (OkHttp WS + `E2eeSession`), `OfflineEventStore` (SQLite), `LocationController`, `MediaHandlers`, `DeviceControllers`, `AirLinkNotificationListener`, `AirLinkAccessibilityService`, and `AirLinkClipboardImeService`.
