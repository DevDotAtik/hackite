# Hack.I.T.E Workbench

A Next.js 16 + TypeScript cybersecurity workbench and OSINT/pentest/network toolkit, paired with **AirLink**—a WebSocket relay and Android companion app for live device telemetry, remote shell, media capture, location tracking, and offline event sync.

## Architecture

- **Web Workbench (`src/`)**: Next.js App Router (`reactStrictMode: true`, Turbopack, Tailwind CSS v4, Framer Motion, Three.js) behind single-admin HMAC-SHA256 cookie authentication (`hackite_admin_session`).
- **AirLink Relay (`relay/server.mjs`)**: Node.js HTTP + `ws` WebSocket relay (`PORT` / `RELAY_PORT` defaulting to `8787`) supporting LAN, Cloudflare Tunnel (`cloudflared`), and Render Docker deployment (`relay/Dockerfile`, `relay/render.yaml`).
- **Android Companion (`android-companion/`)**: Kotlin + Jetpack Compose app (`com.hackite.airlink`, `minSdk` 26, `targetSdk` 35, `compileSdk` 36) with foreground service, boot receiver, offline SQLite event queue, and website-triggered APK builds via `/api/device-link/apk`.
- **Persistence (`src/lib/db/mongodb.ts`)**: MongoDB (`MONGODB_URI`, `MONGODB_DB` defaulting to `airlink`) storing saved devices, relay state, and 9 device history collections.

## Workspace Tool Categories

| Category | Route Prefix | Tools |
| :--- | :--- | :--- |
| **General** | `/app/*` | Overview, Terminal (`src/lib/shell/engine.ts`), Recent Activity, Favorites |
| **Recon** | `/app/recon/*` | OSINT Toolkit, Domain Lookup, DNS Lookup, WHOIS Lookup, IP Intelligence, Subdomain Finder, Username Search, Email Intelligence, Breach Lookup *(unavailable)* |
| **Pentest** | `/app/pentest/*` | Port Scanner, CVE Lookup, HTTP Inspector, Route Discovery (`/api/route-discovery`), Security Headers, SSL Checker, Web Checklist, Active Port Scanner *(unavailable)*, Malware Sandbox *(unavailable)* |
| **Network** | `/app/network/*` | IP Calculator, DNS Resolver, Network Diagnostics, Packet Capture *(unavailable)* |
| **Social Lab** | `/app/social/*` | Phishing Simulator *(educational)*, Email Header Analyzer, URL Analyzer, Lookalike Domain |
| **Utilities** | `/app/utilities/*` | Hash Generator, Hash Identifier, Base64 Codec, JWT Inspector, Password Strength, IoC Regex, Temp Email (`/api/temp-mail`), AirLink Device Link (`/app/utilities/device-link`) |
| **System** | `/app/settings` | Settings |

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env.local` and set your credentials, session secret, and MongoDB connection string:

```bash
cp .env.example .env.local
```

Key environment variables (see `.env.example`):
- `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` — Admin login and HMAC session signing.
- `MONGODB_URI`, `MONGODB_DB` — MongoDB connection for AirLink devices and history.
- `AIRLINK_AUTO_START` — Set to `false` on Vercel/serverless (where `VERCEL=1` is also detected).
- `AIRLINK_RELAY_HTTP_URL`, `AIRLINK_PUBLIC_WS_URL` — External relay URLs when hosting the relay separately.
- `RELAY_PORT`, `AIRLINK_TUNNEL` (`auto` | `off`), `CLOUDFLARE_TUNNEL_TOKEN` — Local/tunnel relay options.
- `AIRLINK_GRADLE_BIN`, `AIRLINK_JAVA_HOME`, `ANDROID_HOME` — Optional overrides for building the Android APK from `/api/device-link/apk`.

### 3. Run Locally

```bash
# Run both the AirLink WebSocket relay and Next.js dev server
npm run dev:all

# Or run individually:
npm run dev          # Next.js dev server
npm run relay        # AirLink relay (default tunnel mode)
npm run relay:wan    # AirLink relay with --wan
npm run relay:lan    # AirLink relay with AIRLINK_TUNNEL=off
```

### 4. Typecheck & Production Build

```bash
npm run typecheck
npm run build
npm run start
```

## Key API Endpoints

- **Auth**: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/session`
- **AirLink**: `GET|POST /api/device-link/info`, `GET /api/device-link/bootstrap` *(public for APK)*, `GET|POST /api/device-link/apk`, `GET /api/device-link/devices`, `GET|PATCH|DELETE /api/device-link/devices/[deviceId]`, `GET|POST|DELETE /api/device-link/devices/[deviceId]/history`, `POST /api/device-link/ingest`
- **Tools**: `POST /api/route-discovery`, `GET|POST /api/temp-mail`
