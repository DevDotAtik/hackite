---
name: airlink-dev-workflow
description: >-
  Use this skill when starting, debugging, tunneling, or building the AirLink
  WebSocket relay, MongoDB persistence, or Android companion APK in this workspace.
---

# AirLink Development & Build Workflow

## 1. Environment & Prerequisites
- Verify `.env.local` has `MONGODB_URI`, `MONGODB_DB` (default `airlink`), and admin auth vars (`ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`).
- For Vercel/serverless deployments, ensure `AIRLINK_AUTO_START=false` and configure `AIRLINK_RELAY_HTTP_URL` / `AIRLINK_PUBLIC_WS_URL`.

## 2. Running the Relay & Web Workbench
- **Full local stack** (Next.js + relay): `npm run dev:all`
- **Relay only**:
  - Default (auto tunnel): `npm run relay`
  - WAN tunnel: `npm run relay:wan`
  - LAN only (no tunnel): `npm run relay:lan`
- **Verify relay health**:
  - `curl -s http://127.0.0.1:8787/health` (check `ok`, `mongoConnected`, `tunnelStatus`, `publicWsUrl`, `lanIps`)
  - `curl -s http://127.0.0.1:8787/bootstrap` (verify `recommendedWsUrl` used by Android APK)

## 3. Building the Android Companion APK
- **Via Workbench UI / API**: `POST /api/device-link/apk` (authenticated) ensures the relay is running, writes `android-companion/airlink-build.properties` and `android-companion/airlink-build.meta.json`, and runs `gradle assembleDebug --console=plain --no-daemon`.
- **Toolchain overrides** (if Gradle/JDK/SDK aren't on `PATH`): set `AIRLINK_GRADLE_BIN`, `AIRLINK_JAVA_HOME` (or `JAVA_HOME`), and `ANDROID_HOME` (or `ANDROID_SDK_ROOT`).
- **Verify APK output**:
  - Check `GET /api/device-link/apk` (authenticated) for `exists: true` and `bakedConfig`.
  - Direct APK artifact path: `android-companion/app/build/outputs/apk/debug/app-debug.apk`.

## 4. Typecheck & Build Verification
- Run `npm run typecheck` (`tsc --noEmit`) before finishing TypeScript changes.
