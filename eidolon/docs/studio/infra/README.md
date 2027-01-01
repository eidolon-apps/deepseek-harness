# Infra requirements and changes for Eidolon Studio

English | [中文](README.zh.md)

[Architecture](../README.md) · [DSH requirements and changes](../dsh/README.md) · [Execution and delivery](../../infra/README.md) · [Desktop Connect checklist](desktop/README.md)

## Summary

**Infra provides resources and policies for any application. Studio Service owns product orchestration.** Existing primitives support on-demand launch, mounts and reconnection. Prioritize deletion protection and exclusive writes on logical Volumes and verify synchronization and recovery. Preserve ordinary Sandbox Connect, OAuth grants and existing reclamation behavior.

This review uses `v0.9.1` of `eidolon-infra-core`. Paths beginning with `internal/` are relative to its `controlplane/`. The console lives in `eidolon-infra-dashboard/apps/customer`. All new policies, fields and operations below are proposals.

| Area | Existing Infra capabilities | Recommendation |
| --- | --- | --- |
| Console and runtime | Login, teams, environments, Apps, Images, Sandboxes, task management, scheduling and metering | The console links to Studio. Studio Service stores bindings, coordinates lifecycle and manages versions and sizes. Keep product state outside Infra |
| Persistence | Named Volume v2, mounts, sync, usage and ephemeral reclamation | Infra offers optional general volume policies and reuses existing release checks. DSH saves application data continuously |
| Backup | File access and Sandbox snapshots | Infra can add volume backups and restoration to new volumes. Studio chooses timing, associates manifests and verifies recovery |
| Access and delegation | OIDC, Sandbox Connect, web OAuth, SDK and model gateway | Studio Service owns application sessions, proxying and credentials. Generalize session handoff, default environment policy or revocable port access only for shared needs |

## Table of contents

- [Console and resource binding](#binding)
- [Choosing between the Modal SDK and Infra REST](#api)
- [Image distribution](#image)
- [Reclamation and deletion protection](#retention)
- [Single writer and generation handoff](#writer)
- [Synchronization and durability](#sync)
- [Backup, recovery and export](#backup)
- [Runtime lifecycle and inactivity](#runtime)
- [Sandbox Connect and browser sessions](#browser)
- [OAuth Connect and resource delegation](#oauth)
- [Sizes, entitlements and metering](#capacity)
- [Guarantees to verify together](#checks)

-----

<a id="binding"></a>
## Console and resource binding

**The console handles user actions required for initial authorization.** Use the customer operation in `internal/server/rest_environments.go` to provision a dedicated restricted environment with default No Access for ordinary members and block anonymous entry. `internal/authz/grant.go` excludes environment creation, administration and deletion from web application grants. The console can offer a verified existing environment. Never claim a namesake automatically.

**Studio Service owns the [product binding](../README.md#service).** `default_workspace_id` can be a workspace the user joined. Check the authenticated principal, workspace role and authorized environment before enrollment. Under `internal/authz/schema.zed` owners and managers retain access to restricted environments. Recheck after ownership transfers, role changes or relaxed access. Suspend admission until verified. Infra owns all team rules.

<a id="api"></a>
## Choosing between the Modal SDK and Infra REST

`docs/adr/0001-modal-wire-protocol.md` and `docs/adr/0004-console-rest-api.md` allow customer REST alongside the Modal wire protocol. **Prefer the SDK for covered resource operations. Infra can expose general management capabilities outside the protocol directly.** The console may also have a REST entry point for the same resource. Both routes share business functions, permissions and audit.

| Caller and purpose | Preferred entry point | Scope |
| --- | --- | --- |
| Console user managing resources | Existing customer REST `/api/v1` | Environments, volumes, files, tasks, metrics, stop and grant management. Use a browser session without SDK keys |
| Studio Service orchestrating instances | OAuth Connect and official SDK | Look up or create an App, resolve an Image, verify volume IDs, create and terminate Sandboxes and obtain port tokens. Customer REST lacks a full Sandbox creation and Connect flow. Studio needs no duplicate |
| User managing storage outside the protocol | Proposed customer REST extensions | Volume policy, backups and restore to a new volume. Preserve default SDK behavior and enforce selected policies on all actual operations |
| Application backend needing policy reads or backup requests | Proposed application authentication for approved operations only | Limit client, principal, workspace, environment, resource and action. Without suitable authorization leave the action to the console user. Never borrow browser cookies |
| Opening Studio, assessing inactivity, resizing, upgrading, DSH readiness and saves | Studio Service application API | Compose the resource operations above. Infra adds no `/studio/*`, Studio scope or workbench scheduler |

### Volume policy example

Use the collection path `/api/v1/workspaces/{workspace_id}/environments/{environment_id}/volumes` defined by `controlplane/api/openapi/customer.yaml`. The following design is illustrative. Existing create and read operations lack these policy fields.

| Operation | Proposed behavior |
| --- | --- |
| `POST` collection | Extend `createVolume` with optional `deletion_protection` and `write_mode`. On initial creation the console user sets `true` and `exclusive` atomically. Omission retains ordinary named volumes and shared writes |
| `GET …/{volume_id}` | Extend `getVolume` to return effective policy. Add occupancy information only for diagnostics. Reads cannot replace atomic checks at mount time |
| `PATCH …/{volume_id}/policy` | Add a general policy operation with version checks. Reject concurrent overwrites and conflicting mode changes. Require distinct permission, confirmation and audit for relaxing protections |
| Backup and restore | If available natively, request asynchronous volume backup, query status and restore to a fresh volume. Keep backups outside the source deletion domain |

**SDK credentials cannot be passed directly to console REST.** In `internal/server/httpserver.go`, `authenticateREST` requires browser sessions for ordinary customer paths. Current `/api/v1/connection/` operations use a model access token. Model tokens, Sandbox Connect tokens and OAuth refresh tokens cannot serve as general REST bearer credentials.

**Minimal extension for applications.** Authorized users configure policy in the console. If Studio Service needs to verify the primary volume before startup, enable backend application authentication for `getVolume` alone. Reuse environment and volume checks in `internal/server/rest_volumes.go` and the `volume.read` check in `VolumeGetById`. Studio Service queries the bound volume ID under the Runtime grant and checks the effective policy. Suspend startup if verification fails. Browser parameters cannot establish effective policy. Changes still require confirmation by an authorized user.

Even for first-party access only, declare authentication per operation in the customer OpenAPI. Reuse application signature and grant checks in `internal/auth/grant.go` with a REST-specific audience. Verify the principal, current permissions and authorized environments under `internal/authz/grant.go`. Deny unmapped actions. Authorize automated backups and entitlement queries separately as needed.

**Implementation constraints.** Maintain the versioned customer OpenAPI in the same control plane. REST and gRPC share caller resolution, authorization, resource services, quotas, metering and auditing. Use `application/problem+json`, stable `reason` values and request correlation IDs. Follow the ADR on `Idempotency-Key` for paid or credential-issuing POST operations. Compare permissions, concurrent retries and replica behavior across entry points. Applications cannot directly access employee APIs, internal listeners, databases, clusters or volume file services.

<a id="image"></a>
## Image distribution

**Prefer existing paths.** Take the [DSH release manifest](../dsh/README.md#image), import by immutable digest from a reachable OCI registry through `Image.from_registry` and reuse Image build, caching and resolution. Distinguish source digest, resulting Infra Image ID and runtime digest. Ordinary names in `internal/server/imagenames.go` are workspace-scoped. Publication in one workspace gives no site-wide name. New workspaces can resolve and cache the same source release locally.

`tests/compat/test_image.py` covers import by tag. Verify digest references, private registry permissions, architecture and startup command on the site. The Sandbox can launch the supported Web profile through the image default command or explicit entry point. Retain referenced images or ensure retrieval by pinned digest. On pull failure never switch to a floating tag or upstream image.

**Conditional change.** `Shareable` in `internal/images/definition.go` restricts base dependencies, build contexts, Secrets and volumes. `internal/server/endpoint_recipes.go` validates dedicated endpoint Servers and dependencies. `internal/store/endpoint_recipes.go` can share reviewed image manifests across workspaces. Extract controlled publishing only if ordinary imports cannot meet site requirements. Restrict platform publishing and exclude user mounts, secrets and snapshots. Never fabricate an endpoint recipe or write image tables directly.

<a id="retention"></a>
## Reclamation and deletion protection

**Keep routine reclamation.** `internal/reaper/reaper.go` calls `DeleteExpiredEphemeral` in `internal/store/objects.go`, which requires both `ephemeral` and a stale heartbeat. In `internal/store/migrations/20261226061200_init.sql` a Volume belongs to an environment and `ephemeral` defaults to false. Create `studio-data` as a named non-ephemeral Volume v2. App and Sandbox expiry are independent of volume retention. No volume heartbeat or global TTL change is needed.

**Explicit deletion can still destroy data.** `VolumeDelete` in `internal/server/volumes.go` allows deletion while mounted. `internal/store/environments.go` and `internal/store/workspaces.go` call `releasedObjects` to check for active or unreleased backends before parent deletion. After release, deletion can still cascade to volumes. Triggers including `volume_deleted` schedule file cleanup.

Add optional `deletion_protection` on logical volumes, off by default. It applies to long-lived model weights, datasets, notebooks and databases. Infra checks volume policy without consulting product bindings or adding a permanent volume type.

- While protected, check and reject direct or cascading deletion within the deletion transaction across REST, SDK, operations and account cleanup. Shutdown, revocation, inactivity, downgrade, nonpayment and App deletion leave protection intact.
- Require separate confirmation by an authorized user to remove protection. Ordinary `contributor` rights do not imply that permission. Show impact, export and backup options. Authorize, delete and audit separately through standard operations. Authorized file edits and removals remain possible. Deletion protection cannot replace backups.
- Before submitting work, Studio Service verifies protection for training and report volumes or designates an authorized durable archive. The executor saves and verifies originals even while Studio is offline. References or transient links cannot serve as durable copies.

<a id="writer"></a>
## Single writer and generation handoff

The site uses JuiceFS. `internal/volumes/mount.go` uses an environment-level `ReadWriteMany` claim with per-volume subdirectories keyed by ID. `sandboxVolumes` in `internal/server/sandboxes.go` resolves mounts and checks permissions. Add optional `write_mode` on the logical volume. Default `shared` permits multi-node writes for training. `exclusive` permits at most one writing instance for applications such as Studio, notebooks and databases. Keep the underlying shared storage.

`sandboxes_live_name` enforces uniqueness of `(app_id, name)` only while `finished_at IS NULL`. A finished Sandbox may still have a backend synchronizing or being deleted. `internal/router/router.go` and `internal/store/sandboxes.go` record `backend_released_at` separately. Customer task details in `internal/server/rest_tasks.go` expose it. A finish time, absence of a live namesake or expiry of a control-plane lease is insufficient to hand off writes.

1. Infra checks occupancy atomically by volume ID when granting writes. Cover Apps, Sandboxes, Functions, image builds, file uploads, copies and removals. Reject competing writes with an identifiable busy reason. Read-only export still requires authorization and consistency checks. Environment permissions govern who may access an idle volume.
2. Infra reuses backend release checks to confirm the former writer can no longer use its mount. `releasedObjects` distinguishes tasks canceled before they acquire a backend. Avoid waiting forever for a release timestamp in that case. During a partition deny new writes if isolation is uncertain. Lease expiry alone cannot close file handles.
3. Studio Service serializes operations per binding and checks generations. On contention wait, retry within limits or report recovery needs. Never create an empty volume to avoid contention. DSH checks [local locks and consistency](../dsh/README.md#storage) after admission. Applications need no copy of Infra's release logic.

<a id="sync"></a>
## Synchronization and durability

| Existing code | Established behavior |
| --- | --- |
| `internal/containers/volumes.go`, `internal/router/volumes.go` | `CommitVolumes` runs `sync -f` on mount paths. On this site `Sandbox.reload_volumes` synchronizes a running instance with writable mounts. The shared filesystem offers no selection of historical volume snapshots here |
| `internal/server/function_volumes_commit.go` | `VolumeCommit` handles mounts in execution contexts such as the current Function task. It supplies no application transaction for DSH in an ordinary Sandbox |
| `internal/router/backend.go`, `internal/router/volumes.go` | Before deletion, eligible running backends get a `finalCommit` attempt. Failure logs a warning and reclamation proceeds. Node loss can preclude that final attempt |

**Normal save.** [DSH drains application writes](../dsh/README.md#save) and performs required file synchronization. Infra defines and verifies which successful operations guarantee recovery on another node. Background sync cannot replace an acknowledgment. If tests show additional sync is required, wrap existing operations and return the outcome. If storage itself cannot meet the requirement, use a suitable durable backend.

**Graceful shutdown.** Studio Service waits for DSH to drain writes and close databases, checks mount synchronization while the Sandbox is live, then terminates through the SDK. Report failures and allow retries. Record saving and release independently. Keep Infra's hard deadlines and `finalCommit` behavior without adding a DSH-specific save protocol.

<a id="backup"></a>
## Backup, recovery and export

`docs/workstreams/w6-sandbox.md` explains that `snapshot_filesystem` excludes mounted volumes and memory. `snapshot_directory` copies files individually and cannot guarantee a consistent tree during writes. Temporary snapshots cannot provide long-term retention of user originals.

- Infra can provide reusable volume backups, retention policies, export and restoration to new volumes. Studio Service chooses backup points such as before upgrades and associates the primary volume, bindings and managed artifact manifests. DSH quiesces writes, ensures database consistency and checks restored content. Track immutable published versions and unfinished work for independent jobs. Keep formats, image version, digests and last success time.
- Protect versioned backups independently of source volume and parent deletion. Rotation affects backup versions only. Restore to a fresh volume, verify sessions, attachments, training records, calls and artifacts, then switch explicitly and isolate the old volume. Never replace a missing primary with empty state.
- Authorized users retain access to usage and export of personal data and approved outputs while stopped. Specify last backup time, maximum potential data loss in disaster recovery and target recovery time. Verify confirmed saves after single-node failure separately from site disaster recovery.

<a id="runtime"></a>
## Runtime lifecycle and inactivity

Use existing SDK paths to reach `AppGetOrCreate` in `internal/server/apps.go`, `submitSandbox` in `internal/server/sandboxes.go` and port access issuance in `internal/server/sandbox_connect.go`. `TestOAuthSandboxCommands` in `internal/server/oauth_sdk_test.go` covers delegated Sandbox creation, commands, environment changes and revocation. Command router checks do not extend to issued port tokens.

| Situation | Studio Service | Infra |
| --- | --- | --- |
| Concurrent opens, reconnects and upgrades | Reuse one operation. Verify original IDs, version and generation. Preserve data and diagnostics on timeout | Check resource permissions, quota and writer occupancy. Report actual probes and task state |
| Readiness, inactivity and graceful stop | Use [DSH application signals](../dsh/README.md#lifecycle) to decide readiness and inactivity, warn before deadlines and coordinate saving | Enforce deadlines, synchronize volumes and terminate. No inspection of training records, conversations or approvals |
| Forced stop, node loss or revoked grant | Reconcile the original task and record whether saves were confirmed. Unknown status cannot establish release | Authorized users retain the console stop action. Reclaim normally and hand off write access independently |

Sandbox settings in `controlplane/cmd/eidolon-controlplane/main.go` default to five minutes with a 24-hour maximum. Studio Service requests the [proposed lifetime](../README.md#capacity) explicitly. WebSockets and SDK commands affect `idle_timeout` and child processes can outlive browsers. Avoid shorter connection idle limits or synthetic activity. `SandboxWaitV2` reports execution outcome. Platform admission governs subsequent mounts.

<a id="browser"></a>
## Sandbox Connect and browser sessions

**Ordinary Connect.** `SandboxCreateConnectTokenV2` in `internal/server/sandbox_connect.go` requires `sandbox.exec` and issues an address and token for one port on a live instance. Each issuance creates a separate address. The site must configure an application domain, signing and routing. A Sandbox with networking fully blocked cannot use this path. Restrict egress according to site capabilities and disable anonymous tunnels.

`internal/routeraccess/connect.go` and `internal/approuter/connect.go` support signature validation, HTTP, WebSockets and ongoing rechecks. Ordinary bearer credentials default to 24 hours and can travel as a Bearer token, `_modal_connect_token` parameter or cookie. The query form sets an HttpOnly cookie containing the same token. The router strips the token before forwarding. Rechecks primarily cover address, expiry and liveness. Caller-supplied `user_metadata` cannot establish identity. Individual tokens cannot be revoked early and remain valid when the issuer loses access.

**Route browser traffic through Studio Service.** The browser holds only its short-lived Studio session. The service retains the port credential. This preserves ordinary Connect behavior while giving Studio control of user sessions, origins and streams. The application backend carries file transfers and WebSocket traffic.

```text
Browser → Studio Service → Infra Application Router → Sandbox ingress → DSH Web
          Studio session   Sandbox Connect            signed request
```

1. Prefer a separate Studio OIDC client with the existing identity provider. Verify the issuer, subject and trusted mapping to the Infra user ID, then check workspace, runtime grant and instance binding. Names, email addresses or redirect parameters alone cannot establish ownership. Keep the application session separate from console cookies.
2. Studio Service selects the browser origin before creating the Sandbox and obtains a Connect address and token through the SDK once it is live. Replace only the backend mapping on instance changes. Check user and generation when resolving the route. Keep tokens out of browsers, logs, redirects and personal volumes.
3. Recheck access on HTTP requests, WebSocket handshakes and open streams. `proxyHTTP` in `internal/approuter/router.go` sends the Connect Host to the backend. The [Studio proxy and image ingress](../dsh/README.md#browser) check browser origin, map authorities and verify short-lived identity proof. Stale generations, a port token alone or anonymous tunnels cannot bypass these checks.
4. On Studio logout, runtime grant loss or instance replacement stop forwarding and close affected streams. Console-local logout does not automatically close an independent OIDC session. If coordinated logout is required, verify single logout or recheck the upstream session, with a bounded delay. Deny renewal on uncertainty.

**Optional general session handoff.** If several first-party apps need the selected workspace or coordinated logout, customer APIs could support one-time handoff. Issue a short-lived code from the console session bound to a registered application, audience, redirect, subject, workspace and original session. The application server redeems it once and sets its own secure cookie. Recheck the session or use logout notifications for invalidation. Transfer identity context alone. Resource operations still require separate authorization. The code needs no Studio ID, DSH details or Sandbox port. Consider optional revocable port sessions in the router only if other products also need them.

<a id="oauth"></a>
## OAuth Connect and resource delegation

**Reuse existing grants.** `docs/adr/0009-web-app-connections.md` defines the web authorization code flow. Users choose a workspace and environments. Studio Service checks `state` and exchanges the code using PKCE and an application signature. `internal/auth/grant.go` checks client ID, refresh token and a per-request assertion for SDK calls. `internal/authz/grant.go` limits actions by current permissions, scopes and targets. Initial setup requires a runtime grant. Model and remote compute access are separate and optional.

| OAuth client | Existing scope | Resources and constraints |
| --- | --- | --- |
| Studio Runtime | `contributor` | Dedicated restricted environment only. Studio Service manages the App, images, primary volume, Sandbox and port access. Never give credentials to DSH tools, user scripts or training jobs |
| Studio Models | `model_invoke` | Select the authorized model environment and obtain a short-lived shared Model APIs token. No SDK actions, private Server or dedicated endpoint access |
| Studio Compute | Request `viewer`, `function_invoke` or `contributor` as needed | Separate restricted compute environment only. Use `viewer` for inspection and volume reads, `function_invoke` to call existing functions and get results, and `contributor` for deployment, volume writes or cancellation |

**Why separate registrations matter.** `internal/store/oauth.go` keeps one grant per `(user_id, workspace_id, client_id)`. New consent replaces scopes, environments and refresh token. Combined SDK scopes apply to all selected environments. Separate clients allow independent revocation and keep compute permissions off personal volumes. `contributor` can execute Sandbox commands, delete volumes and deploy code that uses target Secrets. Validate the entire grant and reject out-of-scope selections. Application allowlists cannot replace Infra permissions or volume protection.

**Target isolation.** OAuth looks up the default environment by name or creates it with `EnvironmentAccess{}` and adds it to the grant. This cannot guarantee restriction. Prefer [console provisioning of a restricted environment](#binding) and bind by ID. Consider declared default access policies with user consent only if more applications need automatic provisioning. In `internal/authz/spicedb.go` task identities can access their own environment. Cross-environment access requires two open environments in one workspace. Keep them restricted. Transfer selected files under authorization and keep remote jobs off the personal volume.

**Studio Service owns application credentials.** Protect refresh tokens and signing keys outside the Sandbox with encrypted storage. Infra grant records keep only token hashes. Verify trusted instance identity, generation, principal, action and target for [hosted DSH calls](../dsh/README.md#delegate). Select credentials by client and audit user and application. Never forward arbitrary SDK calls, provide general signing or run user scripts in the credential process.

In the sibling repository, `browser.server.ts`, `provider.server.ts` and `service.server.ts` under `eidolon-infra-ml-agent/eidolon/server/connect/` illustrate callback binding, credential protection, identity checks, coordinated refresh and revocation. They focus on model grants. A shared application-side Connect client library can serve other apps while Infra retains protocol handling and access decisions.

**Revocation.** Stop affected new calls on notification. `Introspect` in `internal/server/oauth.go` checks token validity. Check current environment grants separately and enforce them again on resource access. Measure revocation delays from short-lived SDK caches. The console retains forced stop after Runtime revocation. Model and compute grants remain separate. Existing remote tasks follow their own lifecycle. Reconcile original calls after reauthorization.

<a id="capacity"></a>
## Sizes, entitlements and metering

[Studio Service owns product sizes](../README.md#capacity), resolves IDs to CPU and memory requests and limits, checks selections on start or resize and records actual allocations. Infra enforces general entitlements, limits, quotas and capacity and meters usage. If the SDK lacks necessary entitlement reads, [customer REST](#api) can expose authorized resource limits and denial reasons independent of Studio plans or prices. Paid upgrades change eligible sizes and downgrades preserve data.

Infra reports runtime duration and resources, remote training or persistent services, shared model calls and storage separately. Reuse background volume measurements in `internal/server/rest_volumes.go` and show measurement time. Stopping Studio leaves other charges possible. Avoid bill estimates without pricing. Preserve data on downgrade.

<a id="checks"></a>
## Guarantees to verify together

Verify these conditions on a real site alongside the [DSH recovery checks](../dsh/README.md#checks).

| Scenario | Expected outcome |
| --- | --- |
| Create a protected volume via console, mount or delete via SDK, then attempt parent deletion | Policy applies across paths with consistent authorization and audit. Apps lacking policy privileges cannot disable protection. Ordinary resources keep prior behavior |
| Interrupted initialization, duplicate names, concurrent opens or service restart | Studio Service recovers the binding without duplicates or false claims. Tabs share one Host |
| Finished but unreleased instance, partition or external volume writes | Block a successor and competing writes while the former writer may remain active. Recover saved data on another node after confirmed release |
| Long shutdown, forced stop, revocation, downgrade, parent deletion or restore | Reclaim compute normally. Retain managed originals, prevent accidental cascades and restore bindings and saved references from an independent recovery point |
| Console cookies, model or port tokens used in place of application credentials, or wrong target | Reject incorrect credentials and unauthorized requests. Application identity permits explicitly granted resource operations only |
| Direct access to old hosts, open WebSockets after Studio logout or independent console logout | Block bypasses and close invalid streams. Verify coordinated logout timing separately. Reject code replay where handoff is enabled |
| Renewed consent, narrower environments, Runtime or Compute revocation and in-flight jobs | Restrict new calls and close invalid runtime access. Retain console stop independently. Separate grants remain isolated and existing jobs can be reconciled |
| Private registry failure, failed upgrade, resize or insufficient quota | Avoid wrong images, overwritten originals and silent substitutions. Preserve a recoverable version and allow reselection or export |
