# Threat Model

Scope: the API service, its datastore, and its third-party integrations. The
browser client is in scope only where it is a trust boundary. Every control
below is implemented in this repository and cited by file and line; the
Residual risk section states what is deliberately *not* covered.

## 1. Assets

| Asset | Sensitivity | Where it lives |
|---|---|---|
| Profile content (work history, contact details) | Personal data | `user_content` schema |
| Generated CV documents | Personal data | Object storage, served by signed URL |
| Credit balance and transaction ledger | Financial | `identity_billing` schema |
| Payment provider signing secret | Credential | Secret manager, never in repo |
| LLM provider API keys | Credential | Secret manager, server-side only |
| Auth0 access tokens | Credential | Browser memory, sent as bearer |

The two Postgres schemas are a deliberate boundary: identity and billing are
separated from user content so a query defect in one cannot trivially reach
the other.

## 2. Trust boundaries

1. **Browser to API.** Everything crossing it is untrusted, including fields
   the UI itself rendered.
2. **API to LLM providers.** Provider output is untrusted input, never
   executed and never trusted for authorization.
3. **Payment provider to API.** Inbound webhooks are unauthenticated at the
   network level and authenticated cryptographically instead.
4. **API to object storage.** The browser never holds storage credentials.

## 3. Actors

- **Anonymous visitor.** Reaches only the marketing surface, health endpoint,
  and public model list.
- **Authenticated user.** Reaches their own data only.
- **Malicious authenticated user.** The primary adversary. Holds a valid
  token and will attempt to reach another tenant's rows by guessing IDs.
- **Payment provider.** Semi-trusted; its identity is proven per request.
- **Network attacker.** Can replay and reorder requests.

## 4. Threats and controls

### T1. Cross-tenant data access (highest severity)

A user with a valid token requests another user's CV or profile item by ID.

Control: ownership is a query predicate, not a UI concern. Every read and
write carries `auth0_user_id` into the `where` clause rather than filtering
after the fact, so a non-owned ID returns not-found instead of a row
(`src/cv/cv.service.ts`, 78 occurrences). Authentication is enforced by
`UseGuards` on 14 of 17 controllers. The 3 without it are public by design:
the health endpoint (`src/app.controller.ts`), the public model list
(`src/models-config/models-config.controller.ts`), and the payment webhook,
which is authenticated by signature instead
(`src/lemon-squeezy-integration/lemon-squeezy.webhook.controller.ts`).

Testable claim: authenticate as user A, request any identifier owned by user
B across all resource routes, and expect no 200 responses.

### T2. Forged or replayed payment webhooks

A forged webhook grants credits, or a legitimate one replayed drains or
duplicates them.

Control: HMAC-SHA256 over the raw body compared with `timingSafeEqual`, so
verification does not leak by timing
(`src/lemon-squeezy-integration/lemon-squeezy.service.ts:458-462`).
Idempotency is keyed on provider event ID, so replay and concurrent delivery
converge to one ledger entry. Failures are recorded and still acknowledged,
which prevents provider retry storms from becoming a self-inflicted denial
of service.

Testable claim: post a valid payload with a wrong signature and expect
rejection; post the same valid event twice and expect one balance change.

### T3. Mass assignment and injection

A request carries fields the client was never offered.

Control: a global `ValidationPipe` with `whitelist: true` and
`forbidNonWhitelisted: true` (`src/main.ts:176-178`). Unknown properties are
not merely stripped, they are rejected, so a privilege-bearing field cannot
ride along silently. SQL access is through Prisma's parameterised query
layer. Raw SQL exists only for pgvector similarity search and embedding
writes (`src/profile-data/services/profile-semantic-search.service.ts`,
`profile-embedding.service.ts`), and every one of those call sites uses a
tagged template literal, which Prisma parameterises. The codebase contains
no `$queryRawUnsafe` or `$executeRawUnsafe` call, so there is no
string-concatenation path into the database.

### T4. Credential exposure

Provider keys or the signing secret reach the browser or the repository.

Control: all provider calls originate server-side; no provider key is
exposed to the client. Secrets are mounted from a secret manager in CI and
are git-ignored locally. Generated documents are never public objects: they
are delivered by signed URLs expiring in 15 minutes
(`src/storage/azure-storage.service.ts:173`,
`src/storage/gcs-storage.service.ts:110`).

### T5. Prompt injection through user content and attachments

An imported CV or pasted job description instructs the assistant to exfiltrate
another user's data or perform an unrequested write.

Control: this is the residual risk the architecture takes most seriously,
because it cannot be solved by filtering. It is contained structurally rather
than detected. Agent tools are the only way the model can act, every tool call
is constrained by a typed schema, and every tool executes under the calling
user's own ownership predicate. The model therefore cannot widen its own
scope: a successful injection can produce wrong content in the user's own
document, but it cannot reach another tenant. Assistant output additionally
never reaches saved data without explicit user acceptance, so an injected
edit remains a reviewable draft.

### T6. Denial of service and cost exhaustion

An authenticated user drives expensive LLM calls to exhaust their balance or
the service budget.

Control: tiered rate limiting, 30 requests per second and 100 per 10 seconds,
applied globally as `CustomThrottlerGuard` and keyed per user for
authenticated requests (`src/app.module.ts:49-60,125-127`). Balance is
checked before the assistant is invoked, and insufficient funds return a
distinct response rather than proceeding.

### T7. Cross-origin and browser-side attacks

Control: `helmet` sets security headers with an explicit CSP restricting
`defaultSrc` and `scriptSrc` to `'self'` (`src/main.ts:121-131`). CORS is an
explicit origin allowlist, not a wildcard (`src/main.ts:136-143`). Assistant
markdown is rendered through an element allowlist with restricted link and
image protocols and no raw HTML, so model output cannot introduce script.

Two deliberate relaxations, both required by server-sent events:
`crossOriginEmbedderPolicy` is disabled and `crossOriginResourcePolicy` is
set to `cross-origin`. `styleSrc` permits `'unsafe-inline'`, required by the
CSS-in-JS runtime. These are accepted, not overlooked.

## 5. Residual risk

Stated plainly, because a threat model that claims total coverage is not one.

- **No penetration test or external audit has been performed.** The claims
  above are design claims backed by code, not by an adversarial engagement.
- **Prompt injection is contained, not prevented.** T5 bounds the blast
  radius to the user's own tenant; it does not stop an injected instruction
  from producing bad content within that tenant.
- **`styleSrc: 'unsafe-inline'`** leaves a CSS injection avenue that a strict
  nonce-based policy would close.
- **No automated dependency-audit gate.** Dependencies are pinned by
  lockfile, but no CI job fails the build on a new advisory.
- **Rate limits are per instance**, so they loosen proportionally as the
  service scales horizontally.
