# Notifications

Phase 7 (in-app notifications) + Phase 10 (notification preferences, durable
outbox). Email/SMS/third-party messaging are explicitly out of scope —
in-app only, DevMailer for auth. No production email provider is configured.

## 1. Notification types

Every membership gets a preference row for each known type. Mandatory types
are always enabled and cannot be disabled by the user.

**Mandatory (always on):**

- `auth.security` — security events (sign-in from new device, password change)
- `system.maintenance` — platform maintenance windows
- `billing.alert` — billing/quota warnings

**Optional (user-togglable):**

- `request.status_changed`, `request.assigned`, `request.priority_changed`
- `work_order.assigned`, `work_order.completion_submitted`,
  `work_order.completion_verified`, `work_order.completion_rejected`
- `sla.breach_warning`, `sla.breached`, `sla.escalated`
- `schedule.due`, `schedule.occurrence_generated`

Preferences are stored per `(organization_id, membership_id)` in
`notification_preferences`. A PATCH to `/api/v1/notifications/settings/preferences`
upserts per-type flags; mandatory types are forced on regardless of input.

## 2. Durable outbox

Notification delivery uses the outbox pattern for at-least-once semantics:

- `createOutboxEvent` is idempotent by `event_id` — `ON CONFLICT (event_id) DO NOTHING`,
  returning `created` or `duplicate`. Replaying the same event_id is safe.
- Events are inserted as `pending` with `next_retry_at = now()` and
  `max_attempts = 5`.
- `claimDueOutboxEvents` atomically claims due pending events (CTE:
  `SELECT ... FOR UPDATE`-equivalent via `UPDATE ... WHERE id IN (...) RETURNING`),
  sets `status = 'processing'`, increments `attempt_count`, and schedules
  the next retry 30s out.
- `resolveOutboxEvent` sets `status` to `delivered` / `failed` /
  `permanently_failed` (when `attempt_count >= max_attempts`), records
  `last_error`, and sets `delivered_at` on success.
- `processOutbox(store, deliver, options)` loops: claim batch → deliver each
  → resolve delivered/failed → repeat until no more due events. The deliver
  callback is responsible for idempotent delivery keyed by `event_id`, so
  redelivery after a transient failure is safe.

**Delivery callback (platform route):** The `POST /api/v1/platform/outbox/process`
handler uses a logging-only deliver callback — it writes a structured
`notification_outbox_delivery` event and resolves as delivered. This lets the
pipeline be exercised end-to-end in dev without a real provider. A real
provider replaces this callback.

**Schema:** `notification_outbox` table — `id`, `organization_id`, `event_id`
(unique), `event_type`, `recipient_membership_id`, `payload` (jsonb),
`status`, `attempt_count`, `max_attempts`, `next_retry_at`, `last_error`,
`delivered_at`, `created_at`, `updated_at`.

## 3. API routes

| Method | Path                                         | Auth                        | Description                                               |
| ------ | -------------------------------------------- | --------------------------- | --------------------------------------------------------- |
| GET    | `/api/v1/notifications/settings/preferences` | auth + `notifications.view` | List all preference types with effective enabled state    |
| PATCH  | `/api/v1/notifications/settings/preferences` | auth + `notifications.view` | Upsert preferences (mandatory forced on)                  |
| POST   | `/api/v1/platform/outbox/process`            | super-admin only            | Claim + deliver due outbox events (dev: logging callback) |

## 4. Delivery guarantees

- **At-least-once:** An event claimed for delivery is resolved as delivered or
  failed before the next claim cycle. A crashed worker between delivery and
  resolve leaves the event in `processing`; it becomes claimable again after
  `next_retry_at`.
- **Idempotent delivery:** The deliver callback must be idempotent keyed by
  `event_id`. Redelivery after a transient failure is safe.
- **Permanent failure:** After `max_attempts` failed attempts, the event is
  marked `permanently_failed` and is no longer retried automatically.

## 5. Frontend

`/settings/notifications` (`NotificationPreferencesPage`):

- Mandatory types render as always-on, read-only toggles.
- Optional types are togglable with auto-save via PATCH.
- The page reflects the effective preference set from the API (mandatory +
  optional, defaults applied).
