# TODO & Known Issues

## High-Priority Bugs / Security Gaps
- [x] **Fix `relay/Dockerfile` missing dependencies**: Updated `relay/Dockerfile` to install both `ws` and `mongodb`, set `type=module`, and default `AIRLINK_TUNNEL=off` for container hosting (e.g., Render). Added matching env var declarations to `relay/render.yaml`.
- [ ] **Authenticate `POST /api/device-link/ingest`**: `src/app/api/device-link/ingest/route.ts` accepts `deviceId` and `deviceSecret` in the body but never calls `verifyIngestDeviceSecret()` from `src/lib/db/mongodb.ts` or `requireAdminApiAuth()`. Enforce device-secret verification before ingesting events.
- [ ] **Protect relay HTTP control endpoints (`relay/server.mjs`)**: `POST /tunnel/start`, `POST /tunnel/stop`, `POST /devices/revoke`, and `GET /devices/live` currently have `Access-Control-Allow-Origin: *` and no auth check. Add a shared secret / bearer token check when exposed publicly.

## Maintenance & Cleanup
- [ ] Review `rough.py` at repo root and remove or archive if it is temporary scratch code.
- [ ] Clean up `android-companion/.kotlin/errors/` build logs if no longer needed for debugging.
- [ ] Ensure `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `ADMIN_SESSION_SECRET` are explicitly set in production environments rather than relying on defaults.
