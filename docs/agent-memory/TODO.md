# TODO & Known Issues

## High-Priority Bugs / Security Gaps
- [x] **Fix `relay/Dockerfile` missing dependencies**: Updated `relay/Dockerfile` to install both `ws` and `mongodb`, set `type=module`, and default `AIRLINK_TUNNEL=off` for container hosting (e.g., Render). Added matching env var declarations to `relay/render.yaml`.
- [x] **Authenticate `POST /api/device-link/ingest`**: Enforced `verifyIngestDeviceSecret(deviceId, deviceSecret)` in `src/app/api/device-link/ingest/route.ts` (returns `401` when missing or invalid).
- [x] **Protect relay HTTP control endpoints (`relay/server.mjs`)**: Added `isAuthorizedControlRequest()` requiring `Authorization: Bearer <AIRLINK_RELAY_CONTROL_TOKEN>` (with timing-safe compare) or loopback-only access when unset, on `/devices/live`, `/devices/revoke`, `/tunnel/start`, and `/tunnel/stop`. Updated `relayControl.ts` and `api/device-link/info/route.ts` to send the header.

## Maintenance & Cleanup
- [ ] Review `rough.py` at repo root and remove or archive if it is temporary scratch code.
- [ ] Clean up `android-companion/.kotlin/errors/` build logs if no longer needed for debugging.
- [ ] Ensure `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `ADMIN_SESSION_SECRET` are explicitly set in production environments rather than relying on defaults.
