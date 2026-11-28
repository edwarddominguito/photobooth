# Kodak architecture and delivery plan

## System boundary

Kodak is an offline-first photo booth for one Windows kiosk in Lianga, Philippines. Phase 1 is a local React/Vite/Tailwind prototype. The browser stores synthetic transaction records and configuration in local storage. Capture, payment and delivery use sample or mock data. For printing, a local loopback print service (`print-service/`, see [docs/PRINTING.md](docs/PRINTING.md)) keeps a persistent, idempotent queue keyed by session ID and prints silently through the installed Windows driver. The Vite server proxies to it. Later phases add FastAPI, SQLite, Electron, and production hardware adapters.

The production design runs Electron with a sandboxed renderer, context isolation, a narrow preload bridge and an app-owned FastAPI process. FastAPI binds to loopback, authenticates the bridge using a process-scoped secret, validates input and authorization, and uses SQLite and an app-owned media directory. The renderer never receives the bridge secret, unrestricted filesystem access or raw printer and camera handles. Dedicated workers own camera access and the local print queue. A future sync worker reads a durable outbox and replenishes digital links without blocking local sales.

## Project layout

```text
.
├── ARCHITECTURE.md            # Phase boundaries, interfaces and acceptance
├── README.md                  # Setup, operation and verification
├── public/                   # Locally bundled sample photography and fonts
├── src/
│   ├── main.jsx              # Prototype entry point
│   ├── App.jsx               # Welcome and top-level kiosk/maintenance routing
│   ├── kiosk/                # Guided checkout, capture, review and fulfillment
│   ├── admin/                # Protected prototype maintenance and reporting
│   └── domain/               # State, workflow actions and replaceable mock adapters
├── backend/                  # Phase 2+ FastAPI, migrations and workers
└── desktop/                  # Phase 5+ Electron, preload and Windows packaging
```

Phase 1 implements only the first four branches. Format money in PHP and compute reporting periods against `Asia/Manila`. Store production timestamps in UTC and prices as integer centavos. Keep the customer interface touch-first, bilingual and independent of internet connectivity.

## Production SQLite schema

- `users(id, username UNIQUE, password_hash, role, active, created_at)` and `auth_sessions(id, user_id, token_hash UNIQUE, expires_at, revoked_at)`. Roles are `owner` and `staff`. Staff may verify tenders and support active sessions. Owner can change pricing, permissions, calibration, exports, backups and authorize reprints.
- `settings(key PRIMARY KEY, value_json, updated_at)` stores typed business, capture, media retention, printer/calibration and inventory configuration. `packages(id, name_en, name_ceb, price_minor, strip_count, digital, shot_count, retake_credits, enabled, sort_order)` enforces four/six shots and whole two-strip sheets. Add-ons are separate catalog rows. `frames(id, name_en, name_ceb, config_json, enabled)` uses validated color/layout fields and local asset IDs. `promotions(id, code UNIQUE, discount_type, discount_value, starts_at, ends_at, enabled)` supports price adjustments with server-side validation.
- `sessions(id, state, package_snapshot_json, quote_total_minor, locale, frame_snapshot_json, filter_id, retakes_used, active_take, resume_code_hash UNIQUE, resume_expires_at, created_at, updated_at, completed_at, version)` freezes items and pricing used by the customer. `session_events(id, session_id, old_state, new_state, actor_id, details_json, created_at)` records transitions. `photos(id, session_id, take, slot, file_key UNIQUE, width, height, purge_at, created_at)` has a unique constraint on `(session_id, take, slot)`.
- `payments(id, session_id, method, status, amount_minor, reference UNIQUE, provider_event_id UNIQUE, verified_by, verified_at, created_at)` models pending, verified, canceled and failed tenders. A partial unique index enforces one verified sale per session. `refunds(id, payment_id, amount_minor, provider_ref UNIQUE, state, reason, actor_id, created_at)` tracks reversals. Production activation consumes a single-use, expiring hashed code within the same transaction that records redemption.
- `outputs(id, session_id, kind, file_key UNIQUE, width, height, sha256, purge_at, created_at)` records print sheets and downloadable strips. `download_tokens(id, output_id, token_hash UNIQUE, expires_at, revoked_at)` uses cryptographically random opaque tokens, private media and short-lived access.
- `print_jobs(id, session_id, output_id, printer_id, sheets, idempotency_key UNIQUE, spooler_id, status, parent_job_id, authorized_by, attempts, updated_at, created_at)` tracks first prints and separately authorized reprints. `inventory_movements(id, kind, quantity, unit_cost_minor, source_job_id, actor_id, created_at)` accounts for paper and estimated ink. Duplicate observations cannot post duplicate usage for a job.
- `audit_events(id, actor_id, action, entity_type, entity_id, created_at, details_json)` and `outbox(id, event_id UNIQUE, payload_json, attempts, next_attempt_at, sent_at)` record operator actions and optional later synchronization. Do not include credentials, access codes or photo bytes in logs or the sales outbox.

Enable foreign keys and WAL, add indexes on session state/time and payment/print status, and migrate explicitly. Use transactions with version checks for session transitions, payment verification and print intent creation. Persist media through a temporary file and atomic rename, with startup reconciliation for interrupted writes. Back up via SQLite's backup API, include necessary media/config separately, and verify integrity and schema compatibility before restoring with the booth in maintenance.

## API contract for Phase 2 onward

Version under `/api/v1`. Success JSON is resource-shaped. Errors use `{ "error": { "code": "...", "message": "...", "retryable": false } }`. A state conflict returns `409`, invalid input `422`, bad credentials `401`, unauthorized actions `403`, and an unavailable peripheral `503`. Use `Idempotency-Key` on session creation, payment initiation and fulfillment submission. Return the original response for the same key and payload and conflict for reuse with a different payload. Mutating session requests include `version` and return an updated resource with the next version.

- `GET /catalog` returns public packages, add-ons, frames, filters, business name and availability. `POST /quotes` accepts `{packageId, addOnQuantity, promoCode}` and returns a short-lived quote with the item snapshot and `totalMinor`. `POST /sessions` accepts `{quoteId, locale}` and returns `{id, state, version, quote, expiresAt}`. `GET /sessions/{id}` requires the active kiosk session credential. `POST /sessions/redeem` accepts a one-time access code and returns the resumed session on successful atomic redemption.
- `POST /sessions/{id}/payments` accepts `{method, version}` and returns `{reference, status, amountMinor}`. `POST /admin/payments/{reference}/verify` accepts `{decision, operatorNote}` with operator identity from authentication. The operator checks actual cash or a trusted merchant record. In Phase 6 a gateway webhook validates the provider signature, event ID, amount and merchant reference before transition, with reconciliation and refund flows on protected routes.
- `PUT /sessions/{id}/style` accepts `{frameId, filterId, version}`. `POST /sessions/{id}/capture` starts four or six shots and returns an operation ID, with an optional shot index for a retake. `GET /sessions/{id}/events` streams state, countdown and capture progress. `GET /sessions/{id}/preview` streams local jpg frames without exposing files. `GET /sessions/{id}/photos/{index}/preview` serves authorized previews. `POST /sessions/{id}/approve` requests composition and fulfillment.
- `GET /sessions/{id}/fulfillment` returns output readiness, print-job status and digital availability. `POST /sessions/{id}/finish` finishes the customer handoff. `POST /sessions/{id}/cancel` applies unpaid cancel or paid recovery policy and returns the resulting state. `GET /d/{token}` serves only the bound output until the token expires or is revoked, with private caching headers. A remote URL exists only when authorized digital delivery is configured.
- `POST /admin/login`, `POST /admin/logout`, `GET /admin/status`, `GET /admin/sales?start=&end=`, and `GET /admin/sales.csv?start=&end=` support maintenance. Protected `/admin/packages`, `/admin/frames`, `/admin/promotions`, `/admin/settings`, `/admin/print-jobs` and `/admin/inventory` provide typed CRUD or list operations as appropriate. `POST /admin/print-jobs/{id}/reprint`, `POST /admin/sessions/{id}/recover`, `POST /admin/backups`, `POST /admin/backups/restore` require explicit authorization and audit events.

Phase 1 maps most of these responsibilities to in-process browser modules. The local web server verifies operator PINs, and prototype records are editable by someone with browser developer tools. Production authentication uses hashed passwords, rate-limited attempts and expiring tokens after a first-run owner enrollment. Block renderer navigation to arbitrary origins, new windows and developer tools in the deployed kiosk. Validate local API origin and request auth. Store private photos outside the web root, purge on schedule, and revoke links on deletion.

## Session state machine

```mermaid
stateDiagram-v2
    [*] --> Welcome
    Welcome --> Package
    Package --> AwaitingPayment
    AwaitingPayment --> Styling: verified or demo-confirmed tender
    AwaitingPayment --> Canceled: unpaid cancel or expiry
    Styling --> Ready
    Ready --> Capturing
    Capturing --> Review: expected shots available
    Review --> Capturing: retake credit and selected shot
    Review --> Processing: approved
    Processing --> Fulfilling: output rendered
    Fulfilling --> Complete: outputs ready and delivery state shown
    Complete --> Welcome: manual finish or timed reset
    Canceled --> Welcome
    Styling --> Recovery: paid interruption
    Ready --> Recovery: paid interruption
    Capturing --> Recovery: capture failure or shutdown
    Review --> Recovery: paid interruption
    Processing --> Recovery: render failure or shutdown
    Fulfilling --> Recovery: failed or ambiguous printing
    Recovery --> Styling: authorized restart before exposure
    Recovery --> Review: usable shots available
    Recovery --> Fulfilling: safe authorized retry or operator resolution
```

Keep the active session isolated from the previous customer. No payment callback, hardware response or timeout may advance a different session. Phase 1 simulates payment confirmation and adapter timing and recovers interrupted paid mock sessions through maintenance. In production, an unpaid expiry is final and a paid interruption is recoverable without a second charge. A retake replaces its selected shot only after the new exposure has been saved. An ambiguous print submission is persisted for operator inspection. Automatic retry is permitted only when there is evidence the original submission could not have printed. Customer completion and physical print confirmation are independent facts.

## Hardware and operating constraints

- **Canon EOS 1200D.** Canon's regional SDK page lists the EOS 1200D for its Windows EDSDK, with SDK support for remote capture, image transfer and live-view access. Canon's exact-model EOS Utility guide documents USB remote live view, shutter triggering and transfer. Verify the chosen SDK version and license, Windows 11 x64, actual body firmware and kit lens, busy/timeout handling, USB reconnect, continuous power and standby on the physical booth. EOS Utility and the production adapter need exclusive access in testing. OpenCV is for webcam input and image processing. [Canon developer resources](https://asia.canon/en/campaign/developerresources/sdk) · [Canon Philippines EOS 1200D guide](https://ph.canon/en/support/8202023400)
- **Epson L3210.** Epson Philippines specifies borderless printing up to 4R and lists a Windows 11 driver. Its quoted borderless 4R time is about 90 seconds per sheet under its test conditions. Measure actual throughput for two-sheet Group orders. Compare 4R glossy photo presets, borderless driver expansion and standard margins. Use a 1200×1800 canvas at 300 DPI, two 600×1800 strips, a center cut guide, configurable safe insets and an optional uncut mode. Measure a calibration sheet and verify no faces or branding are clipped. The operator cuts strips manually unless delivering the uncut sheet. [Epson product specifications](https://www.epson.com.ph/For-Home/Printers/Home-Office-Printers/Epson-EcoTank-L3210-A4-All-in-One-Ink-Tank-Printer/p/C11CJ68501) · [Epson driver support](https://www.epson.com.ph/Ink-Tank-Printers/L-Series/Epson-EcoTank-L3210/s/SPT_C11CJ68501) · [Borderless expansion](https://download4.epson.biz/sec_pubs/l3210_series/useg/en/GUID-89718614-F931-4C9C-A56C-38058798AE43.htm)
- **Windows print and kiosk behavior.** Windows `COMPLETE` can mean a job was sent to the printer and some drivers report `PRINTED` without true end-of-job status. Track submitted, device-reported, failed, ambiguous and operator-confirmed outcomes separately. Validate the installed Windows edition before choosing Shell Launcher or another restricted Windows sign-in strategy. Verify boot, password-protected maintenance, Explorer/keyboard escape controls, touchscreen, disk capacity and UPS shutdown on the actual EliteDesk. [Win32 print status](https://learn.microsoft.com/en-us/windows/win32/printdocs/job-info-2) · [Windows Shell Launcher](https://learn.microsoft.com/en-us/windows/configuration/shell-launcher/)
- **Environment and offline limits.** Size photo retention and minimum free space for the 256 GB SSD. Verify sustained LED illumination and shutter exposure, camera power endurance and the UPS runtime with the booth's load. Cash stays available offline. GCash/manual validation requires an operator to check trusted merchant records, and phone delivery requires configured network reachability. No real device or gateway testing is part of Phase 1.

## Phase acceptance criteria

1. **Interactive prototype.** Start locally from documented commands. Complete English and Bisaya flows for printed and digital packages with simulated tender, frame and filter selection, automatic countdown, four/six captures, package retakes, export preview, optional digital handoff and automatic reset. On Windows with an installed printer, verify the A4 print submission and cut guide. Observe local administrative role gates, reporting, editable catalog/settings, inventory and paid interruption handling. Use loopback resources after page load.
2. **Local backend.** Migrations initialize a clean database and preserve existing records. A restarted backend keeps configuration, sales, active sessions and job intents. The API validates roles, quotes, money and legal state transitions, rejects duplicate submissions, and uses restricted loopback access. Backup and restore pass an integrity check.
3. **Camera integration.** Run consecutive webcam sessions and unplug/reconnect recovery first. On the actual Canon run live view, manual settings, shutter and full-resolution transfer for four/six shots and a retake. Test standby, USB disconnect, reconnection and continuous power. Record the SDK, firmware and Windows versions used.
4. **Image processing and printing.** Verify dimensions, DPI, aspect-preserving crops, filters and frame safe areas. Physically calibrate 4R at both cut/uncut settings with the actual L3210. Test queue state, authorized reprint, low paper, disconnection, spooler restart and ambiguous print outcome without duplicate physical output.
5. **Kiosk deployment.** Install Electron on the EliteDesk, verify boot/startup, restricted Windows account and escape-key controls. Complete touch journeys offline, survive controlled shutdown, restart in the correct recovery state and demonstrate retention cleanup.
6. **Payment integration.** Use an authorized merchant gateway and its sandbox before activation. Signed callbacks, exact amount/currency checks, reconciliation, duplicates, invalid signatures, expiration, refunds and cancellations pass. Cash remains usable offline. No screenshot-driven approval.
7. **Optional cloud.** Enable Railway only when needed. An outage leaves local checkout and printing available. Retry transfers without duplicate records and enforce private, consented, expiring downloads and revocation. Keep customer photos local until digital delivery is authorized.
8. **Production testing.** Run repeated and mixed sessions through a full operating day on the installed booth. Record results for power loss, app crashes, internet loss, printer faults, camera disconnect, duplicate payments and storage pressure. Operators demonstrate safe recovery, backup restoration and privacy retention before a commercial launch.
