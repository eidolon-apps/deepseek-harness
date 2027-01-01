# Desktop compute and the separate Connect experiment

English | [中文](README.zh.md)

[Infra architecture](../README.md) · [Desktop behavior and configuration](../../distribution/connect/README.md)

## Summary

**Preview 0.3.0 only uses the plugin's compute account.** Existing sites need a trusted SDK endpoint, console login, a workspace and token revocation. Verify login, logout, expired permissions and the default off state of automatic compute. No shared model, Studio OAuth registration or broker is required. The remaining sections apply only to a possible future experiment.

## Table of contents

- [Platform requirements for the experiment](#infra)
- [Studio service responsibilities](#studio)
- [Joint acceptance](#checks)

-----

<a id="infra"></a>
## Platform requirements for the experiment

Paths are relative to `eidolon-infra-core`. Start with the existing mechanisms in `docs/web-app-connect-guide.md` and `docs/adr/0009-web-app-connections.md`.

| Owner | Deliverable | Acceptance |
| --- | --- | --- |
| Identity and console | Customer Keycloak, registration, SMS verification and return to consent | New, returning and team-only members resume the same request. Check SMS, throttling and test switches. Show the paying workspace before consent. |
| Platform operations | Register Studio Models and Studio Compute per deployment. Issue `client_id` and `kid` and receive only the respective RSA public keys | Both clients allow the exact fixed callback `https://<studio-service>/connect/callback`. Separate development, preview and production. Use production TLS and independent keys. |
| Model service | Confirm gateway origin. Publish a chat model with tools, limits and metering | `model_invoke` returns a model token and a trusted `model_base_url`. Verify `/v1/models`, streaming, tools, exhaustion and usage ownership. Call the listed `id`. |
| Compute and permissions | Prepare a restricted training environment and verify isolation and membership | `contributor` permits deployment, execution and writes. Approve only one verified training environment. A model grant cannot use the SDK. Keep personal volumes, sensitive secrets and unrelated projects out. |
| Control plane | Verify renewal, introspection, revocation notifications and enforcement latency | Consent replaces the previous grant for the same user, workspace and application. When another device reconnects, stop using obsolete credentials and request consent again. |

**Optional platform work.** Direct access without the Studio service requires native public clients, redirect or device authorization, device revocation and scoped SDK access. The existing web protocol requires `private_key_jwt`. Never distribute a shared key or fall back automatically to an ordinary SDK token.

<a id="studio"></a>
## Studio service responsibilities

The [local integration handler](../../../../studio/connect/broker.mjs) takes three origins, `origin`, `infra` and `models`, and separate `{ id, kid, key }` records for `clients.models` and `clients.compute`. Each `key` is a distinct RSA private key object of at least 3072 bits. Operations supplies the listener and keys. The service handles client assertions, PKCE, browser cookies and one-time state. The app receives an in-memory ticket and short-lived model access.

| Endpoint | Purpose |
| --- | --- |
| `POST /connect/start`, `GET /connect/go` | Create a five-minute pending request per resource. Keep the browser URL separate from the desktop ticket. |
| `GET /connect/callback`, `POST /connect/poll` | Check browser and state, then sign the code exchange. Return the result to the desktop ticket holder. |
| `POST /connect/access` | Renew model access with a refresh token and a new signed assertion. Only model grants qualify. |
| `POST /connect/cancel`, `POST /connect/revoke` | Cancel pending approval or revoke one connection. Preserve the other grant. |

**Keep the integration handler private.** Single-process tickets last up to eight hours and disappear on restart. Before public access Studio needs device binding and matching confirmation codes, throttling, session storage and expiry cleanup, encrypted storage, key rotation, redacted audit records, revocation events and introspection fallback. Never log browser links, tickets or OAuth credentials.

**Cloud training handoff.** Studio needs the official SDK’s `from_oauth_credentials` on the server. Before dispatch verify the user, workspace, grant, restricted environment ID, files, confirmed costs and idempotency key. Allow approved SDK operations only. Reject generic signing and arbitrary forwarding. Check the original job after failure. CLI tokens and automatic compute remain separate.

<a id="checks"></a>
## Joint acceptance

First exercise registration, existing sessions, denial, mismatched accounts, revocation and renewed consent on a test site. Check streaming and billing with non-sensitive examples. With explicit cost approval run a minimal training job and verify refusal, revocation, network recovery and single billing. See [desktop verification](../../distribution/connect/README.md#checks) for local coverage.
