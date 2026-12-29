# DSH requirements and changes for Eidolon Studio

English | [中文](README.zh.md)

[Architecture](../README.md) · [Infra requirements and changes](../infra/README.md) · [Training architecture](../../architecture/README.md)

## Summary

Users returning on another instance or browser should find all saved content and see what finished, stopped or still runs remotely. **DSH determines when work is saved and what can safely resume.** [Studio Service](../README.md#service) manages instances, browser access and delegated calls. Infra enforces resource policies. The proposed changes target hosted mode. Local DSH retains its launch and sign-in behavior.

| Reusable capability | DSH change |
| --- | --- |
| Web profile, Cordis plugins and Playground | Custom image, hosted configuration, startup checks and graceful shutdown |
| Session events, attachments, inbox, Playground store and orders | Draft recovery across origins, durable acknowledgments, write failure handling and crash recovery |
| Connection authentication extensions and Infra plugin | Verified identity, delegated calls, explicit target environments and permission changes |
| Training submission identifiers, receipts, status and follow-up | Reconcile runs across Hosts and distinguish shutdown, cancellation and release |

## Table of contents

- [Image, startup and upgrades](#image)
- [Durable paths and filesystem](#storage)
- [Save acknowledgments and browser state](#save)
- [Readiness, activity and shutdown](#lifecycle)
- [Task state and recovery](#tasks)
- [Browser identity and Web access](#browser)
- [Calling Infra on behalf of the user](#delegate)
- [Recovery and access checks](#checks)

-----

<a id="image"></a>
## Image, startup and upgrades

**Reuse.** Launch Web through the repository's [CLI profiles](../../../../apps/cli/README.md#profiles) with the [Eidolon plugin configuration](../../../packages/infra/cordis.patch.yml) and [Playground](../../../packages/infra/README.md). Prefer separate profile settings, plugins and existing services for hosted behavior. Limit shared DSH changes to capabilities missing from those extensions, such as durable acknowledgments. This limits overlap with upstream changes.

**Build.** CI builds the [Studio image](../README.md#image) from a pinned `eidolon_dev` revision. The release manifest ties together source, DSH, plugins, Node.js, Python, Git, native modules, CLI wheel, dependency locks, image digest and readable and writable data formats. Test the same artifact. Exclude user directories, SDK credentials, OAuth private keys and site secrets.

The [CLI installer](../../../packages/infra/src/cli.ts) creates a `cli` virtual environment in the plugin home and rebuilds it according to the wheel and dependency digest. In hosted mode, place fixed tools and base templates in `/opt/eidolon` and let the plugin use that environment. An empty mount cannot hide the tools, and an old volume cannot replace updated dependencies. Keep personal extensions, manifests and preferences on the volume.

**Initialization and migration.** Studio Service authorizes initialization only on a verified new volume. DSH creates a content marker and checks it against the binding on later starts. An empty directory or missing marker requires recovery. Merge platform settings by version and preserve user patches. Deployment controls hosted authentication, addresses and isolation. Before upgrading, stop writes, check [Session formats](../../../../docs/session-format-status.md), SQLite versions and plugin compatibility, and keep a [consistent recovery point](../infra/README.md#backup). Studio Service switches bindings only after the migrated copy passes integrity and readiness checks. On failure isolate the copy and restore matching software and data. Never open incompatible data with older software.

<a id="storage"></a>
## Durable paths and filesystem

Infra mounts `studio-data` at `/data`. DSH fixes [home paths](../../../../packages/util/home-paths/src/index.ts), working directories, UID/GID and permissions so existing absolute paths, hidden files and relative references survive node changes. All retained user content defaults to this volume or an explicit durable destination.

| Path convention | Save and recovery requirements |
| --- | --- |
| `HOME=/data/home`, `DSH_AGENTS_HOME=/data/home/.agents` | Retain personal tools, Skills, settings, extension manifests and dependency locks. Keep unique copies off the writable container layer |
| `DSH_HOME=/data/home/.dsh` | Keep user state together, including `sessions/`, `storages/`, `attachments/`, `profiles/`, history, workspace groups and references. Discard only verified rebuildable caches |
| `$DSH_HOME/data/eidolon/playgrounds.sqlite` | Follow [Playground persistence](../../architecture/persistence/README.md) for sessions, tasks, experiments, proposals, layouts and run references. Back up any database journals required for recovery |
| `$DSH_HOME/eidolon-train/`, `$DSH_HOME/eidolon-infra/` | Retain orders, splits, input versions, submission markers, receipts, results and non-secret connection settings. Store hosted grants by reference only |
| `/data/projects` | Default working directory. Retain repositories, uncommitted files, uploads, notes, code, datasets and outputs. Identify temporary paths and support per-Playground export |

**Assumptions to verify on site storage**

- [JSONL session storage](../../../../packages/session/session-persistence-jsonl/README.md) relies on session locks, hard links for first publication and synchronized appends. Verify `flock`, hard links, atomic rename, `fsync`, tail repair, abnormal exit and cross-node reads on the JuiceFS mount in a real Sandbox.
- [SQLite storage](../../../../packages/storage/storage-sqlite/src/index.ts) defaults to WAL. The [Playground plugin](../../../packages/infra/src/train/playgrounds/index.ts) accepts a journal mode. Evaluate `journalMode: delete` first and verify locks, transaction commits, crash recovery and repeated remounts. A journal setting alone gives no durability guarantee.
- The Playground database also uses a [PID file lock](../../../../packages/util/atomic-write/src/index.ts) that can only identify processes in the same local PID namespace. Stale locks and PID reuse can block recovery or mislead another container into assuming the former writer exited. Obtain [exclusive access from Infra](../infra/README.md#writer) before DSH checks lock ownership. Stop writes and report uncertainty. Never bulk-delete locks on boot.

If another node cannot recover confirmed writes, change the affected backend or storage type before enabling those writes. Periodic copies of a local SQLite file can miss recent commits or capture inconsistent state.

<a id="save"></a>
## Save acknowledgments and browser state

**Current gap.** The [prompt handler](../../../../packages/api/session-controller/src/commands.ts) checks `requestId` for duplicates and can return `accepted` after `steer` or `followup`. The [inbox](../../../../packages/core/agent-loop/src/inbox.ts) records events, but [JSONL storage](../../../../packages/session/session-persistence-jsonl/src/storage.ts) buffers live events. The [client](../../../../packages/client/ui-conversation/src/client/service.ts) may clear input on the echo before the final response. Waiting for the RPC alone cannot establish cross-node durability.

| User action | Hosted save condition | Failure or reconnect |
| --- | --- | --- |
| Edit drafts, annotations and portable preferences | Send content and revision to the Host. The [draft store](../../../../packages/client/ui-conversation/src/client/stores.ts) uses `localStorage`, which cannot carry state across instance origins or devices | Retain pending state and both versions on conflict. Keep offline bytes visibly unsynced |
| Paste, upload or generate files | Reuse [durable attachments](../../../../docs/subsystems/attachment.md). Persist and verify bytes before references. Add durable staging and recovery for [browser-owned draft attachments](../../../../packages/client/ui-conversation/src/client/input/hub.ts). Separate temporary receipts from file IDs | Publish complete files only. Allow retries and receipt renewal. Keep draft files when upload receipts expire |
| Send, steer, queue or edit queued work | Acknowledge saving after events with stable request IDs pass `session/flush`, references and required indexes are recoverable and storage satisfies durability requirements | Render echoes while retaining a retryable copy until durable acknowledgment. Query the original ID on timeout. Verify durability on duplicates too |
| Create tasks, approve or perform side effects | Save task ID, input version, target, authority, decision and stage before execution. Retain reconciliation IDs across files and databases | Block dependent operations on quota, read-only, write or sync errors. Show pending items and allow retries. Never silently fall back to temporary disk |

Resume streaming output at the last saved position. Distinguish input acceptance, durable saving, remote acceptance and completion. See [Infra synchronization semantics](../infra/README.md#sync) for the split between application writes and storage synchronization.

<a id="lifecycle"></a>
## Readiness, activity and shutdown

DSH reports readiness, activity and save outcomes to [Studio Service](../README.md#service) over a protected application channel. Both sides check Studio ID, Sandbox ID, generation and caller identity, rejecting stale actions and duplicate effects. This coordination stays within the application. Infra handles [general probes, sync, termination and reclamation](../infra/README.md#runtime) without interpreting DSH domains or running application shutdown callbacks.

| Signal | What DSH must establish |
| --- | --- |
| Ready | The original volume and version match. Ownership is valid, data is readable and writable, authentication is active, and sessions, Playground database and required plugins work. The [Playground service](../../../packages/infra/src/train/playgrounds/index.ts) can log `FileLockError` and let other services start. Check actual Playground domains and report corruption or absence |
| Activity | Distinguish interactions, local model calls, tools and children, unsaved work, pending approvals and remote-only execution. Once saved, waiting for a decision or remote job alone need not keep the instance alive |
| Draining | Stop admission and warn about local interruption. Checkpoint queues and tasks, stop local execution and remote tracking, drain session, attachment and file writes, and close databases. Keep writes closed while Infra synchronizes and releases the instance |
| Save failure or forced exit | Identify pending items and allow retries on graceful-stop failure. Hard deadlines, crashes and loss of write access preclude reliance on shutdown callbacks. Check the last confirmed point and unresolved effects on return |

<a id="tasks"></a>
## Task state and recovery

| Work at shutdown | Behavior after restart |
| --- | --- |
| Saved queue items, approvals and unsubmitted tasks | Restore order, input revisions, decisions and cancellations from sessions and training records. Recheck access and validity. Seek fresh approval outside the original scope |
| Local shells, tools and model generation | Keep saved stages, outputs and receipts. Mark interruption and resume only from verified checkpoints. Check the original operation before repeating uncertain external writes |
| [Schedules](../../../../packages/schedule/schedule/README.md) | Preserve definitions and targets. Delivery requires an online Host. Repeating schedules deliver only the latest missed occurrence on restart. Punctual offline work requires an independent Infra submission in advance. Studio adds no scheduler |
| Deployed training, reports or services | Shutdown ends local tracking. Each resource follows its own Infra lifecycle. Query it on return. Request cancellation and release separately and await confirmation. Disconnection proves neither |

**Recovery after losing a training submission response**

1. The [launcher](../../../packages/infra/train/launch.py) already records an order, random `nonce` in `.submitting`, `.app`, `.call` and local results. Hosted mode must make the record recoverable before `deploy` or `spawn`. Retain the site, principal, workspace, environment, run ID, input version and target volume ID.
2. The [remote function](../../../packages/infra/train/job.py) writes and commits `receipt.json` to a named volume before processing, records progress in `state.json` and saves `result.json`. Save retained models, reports, predictions and logs to protected destinations with verified versions, paths and digests. Transient return values and logs expire.
3. [Run tracking](../../../packages/infra/src/train/runs.ts) distinguishes Host teardown from user cancellation. `resume` only follows existing work. Query a known call ID or recover it from a receipt with the matching `nonce`. Check durable storage after transient results expire. Missing evidence, identity mismatch or unconfirmed release require reconciliation without resubmission or assumed success.
4. Check [recovery](../../../packages/infra/tests/run-recovery.spec.ts) from the original Session. Verify unattended recovery of [reports](../../../packages/infra/src/train/reports.ts) and runs after restart and prevent duplicate tracking across tabs.

<a id="browser"></a>
## Browser identity and Web access

**Origin.** Users visit a dedicated origin provided by Studio Service. Isolate origins per Studio and change only the backend address when replacing an instance. Bind the [Web listener](../../../../packages/bundle/web-app/README.md#public-deployments) to a concrete IP and port and set `--public-url` and `--trusted-host` explicitly. The image can bind DSH to loopback and receive Connect traffic through an ingress process in the image. The public origin is known at startup. Studio Service obtains the Connect address once the Sandbox is live.

**Proxy and origin checks.** The [Infra router](../infra/README.md#browser) forwards the Connect hostname. DSH [Host and Origin checks](../../../../packages/client/connection/src/api-request-trust.ts) require matching authorities. Studio Service validates browser origin, session, ownership and current grants, strips incoming identity headers and holds the port token. Only after verifying short-lived proof issued by the service may the image ingress restore Host from the configured public origin for this generation, retaining checks against the original Origin. Reject mismatches, direct access or a port token alone. Never disable origin checks or trust arbitrary forwarding headers.

**Hosted authentication plugin.** The [authentication interface](../../../../packages/client/connection/src/rpc.ts) returns an existing `PeerScope` synchronously. Studio Service handles asynchronous session checks. DSH locally verifies the issuer, audience, principal, workspace, Studio, generation, origin and expiry using a trusted public key and maps to a pre-established authorized Peer. Ignore `user_metadata` for identity. Close affected Peers and streams when sessions expire, runtime grants are revoked or instances change. Recheck on reconnect. Cover HTTP, WebSockets, uploads and downloads.

The [authentication registry](../../../../packages/client/connection/src/authentication.ts) takes the first accepting provider. Adding one plugin leaves other entry paths available. The hosted [Web configuration](../../../../packages/bundle/web-app/cordis.patch.yml) must disable the default launch token, credential URL output, automatic browser opening and alternative entry paths such as [QR pairing](../../../../packages/client/remote-connection/README.md), including their server handlers. Hiding controls alone cannot restrict access.

<a id="delegate"></a>
## Calling Infra on behalf of the user

**Current gap.** [CLI sign-in](../../../packages/infra/python/eidolon_cli/auth.py) uses a separate SDK token flow and site credentials file. [Site initialization](../../../packages/infra/python/eidolon_cli/site.py) filters most `MODAL_*` variables and sets its own configuration and profile. [Identity checks](../../../packages/infra/train/identity.py) use the site, names and a potentially empty default environment. Injecting environment variables alone cannot safely reuse web Connect.

- Query Studio Service for [grants and available scopes](../infra/README.md#oauth) in hosted mode. Bind approvals, orders and follow-up to stable principal, workspace and target environment IDs. Select the target explicitly for every operation. Reconfirm changes to site, principal, recipients or purpose.
- DSH keeps order, status and result logic. Submit specific model, volume, input delivery, deployment, status and cancellation requests to Studio Service. The service checks identity, generation, target and operation before selecting SDK, model gateway or [applicable customer REST](../infra/README.md#api). Only Studio Service can use the Runtime grant to manage instances. DSH tools and user code cannot obtain or borrow it.
- Transfer approved files or shards only and retain digests and recipients. Report unsupported scripts explicitly. Never fall back to shared keys, local accounts or a general signing proxy. Run user Python only in authorized isolated environments. Keep long-lived platform credentials out of browsers, shells, images, logs and personal volumes.
- Show model and compute grants separately. Stop affected calls on revocation or expiry while preserving history, orders and artifact references. Reconcile the original target and state after reauthorization. Distinguish unavailable access from an empty task list.

<a id="checks"></a>
## Recovery and access checks

These are conditions for the design to hold. Existing unit tests cannot substitute for a live deployment.

| Scenario | Required outcome |
| --- | --- |
| Kill immediately after writing and reopen on another node, origin and browser | Saved branches, queued messages, draft attachments, Playground revisions, approvals and files are readable. Unconfirmed items are distinct. Databases and session logs agree |
| Full volume, lost or stale lock, interrupted migration or partial corruption | No automatic initialization, new side effects or false readiness. Recover originals from a compatible recovery point |
| Lost submission response, expired transient result or reauthorization | Follow the original task once. Recover its result or require reconciliation. Ending local tracking leaves independent jobs intact |
| Connect address changes under the same Studio origin, or a caller forges identity or reuses an old route, default token or QR code | Valid requests to the new instance succeed. Reject stale generations, wrong origins and API calls, uploads or WebSockets without Studio Service verification. Keep long-lived platform secrets out of work directories, tool output, model context and logs |
| Run [restricted commands](../../../../packages/sandbox/sandbox-local/README.md) under gVisor | Verify native modules, `bwrap` and Landlock support and actual enforcement. Report unavailable isolation if insufficient. Never relax policy automatically |
