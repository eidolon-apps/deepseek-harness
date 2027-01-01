# Eidolon Studio architecture review

English | [中文](README.zh.md)

[Design overview](../README.md) · [DSH requirements and changes](dsh/README.md) · [Infra requirements and changes](infra/README.md)

[Studio branding and macOS distribution](distribution/README.md) covers the shared interface and local installation.

## Summary

Users open Studio from the Eidolon Infra console and work in our build of Eidolon DSH in a browser. Stopping it releases CPU and memory. Users can return to their conversations, plans, tasks, approvals and artifacts on another node, version or compute size. Independently submitted remote jobs can keep running and incurring charges.

**Each eligible personal workspace retains one Studio record and one named data volume, with at most one writable CPU Sandbox on demand.** Studio Service coordinates resources and proxies browser access. Infra enforces general resource policies. DSH saves and restores user work. GPU jobs run independently on Infra. This proposal and its companion reviews distinguish existing capabilities, proposed changes and conditions to verify.

## Table of contents

- [Console entry and resource ownership](#ownership)
- [Studio Service and API responsibilities](#service)
- [Image and runtime](#image)
- [Where data lives](#data)
- [Reclamation, deletion and recovery](#retention)
- [Startup, shutdown and task recovery](#lifecycle)
- [Sign-in and Connect authorization](#connect)
- [Compute selection and metering](#capacity)
- [Decisions and conditions to verify](#review)

-----

<a id="ownership"></a>
## Console entry and resource ownership

The **Studio** entry in the Infra customer console opens a separate tab. On first use, users review workspace, access, ownership and resources retained after shutdown, confirm a dedicated environment and runtime grant, then select a size. On return the Studio page shows status, version, size, storage usage and verifiable remote jobs. Multiple tabs share one instance.

```text
Infra Console ──→ Studio Service ──→ Modal SDK ──→ Infra
      └─────────→ Infra customer REST

  Personal Workspace
      ├─ Environment · studio (restricted)
      │   ├─ App · eidolon-studio
      │   │   └─ Sandbox · studio-runtime × 0..1  ←  Eidolon Studio Image
      │   └─ Volume v2 · studio-data → /data
      │       ├─ home/
      │       └─ projects/
      └─ Environment · <authorized compute target> (restricted)
          ├─ Functions / Servers
          └─ Volumes · inputs / training / reports / artifacts
```

Studio uses Infra workspaces, teams, roles and audit without adding another workspace or team edition. Studio Service checks verified identity and resource ownership for eligibility. The console default workspace cannot establish personal ownership. The dedicated restricted environment denies ordinary members by default and blocks anonymous entry. Owners and managers retain platform privileges. Switching workspaces leaves data in place.

Infra workspaces own resources and quotas. A [DSH workspace](../../../packages/workspace/workspace/README.md) groups sessions and directories. Each main session has its own [Playground](../playground/README.md).

<a id="service"></a>
## Studio Service and API responsibilities

Studio Service is a lightweight application backend shared by users. It can run independently or within an existing Eidolon application backend. Running outside user Sandboxes lets it manage bindings, show status and initiate recovery while instances are off. Hosting the service and proxying browser traffic incur costs.

| Owner | Responsibilities and access |
| --- | --- |
| Infra console | Offer the entry point. Use customer REST with the user session to create restricted environments, manage volume policies, inspect usage and keep the general task stop action available |
| Studio Service | Own bindings, releases, sizes, application sessions and OAuth credentials. Use the official Modal SDK for App, Image, Volume, Sandbox and Connect. Use authorized general REST operations for capabilities outside that protocol |
| Infra | Check identity, permissions, quotas and capacity. Schedule and reclaim instances, enforce volume policy, meter usage and audit operations. Infra owns resource state |
| Eidolon DSH | Run the workbench and plugins. Persist sessions, training records, tasks and original files. Report readiness, activity and save outcomes to Studio Service |

**Studio Service retains only the product bindings it needs.** Record stable Studio, user, workspace, environment, App and volume IDs, image and data versions, size selection, current Sandbox ID, generation, last activity, initialization progress and stop outcome. Reference grants and backup manifests and encrypt credentials separately. Instance replacement updates only runtime bindings. Infra needs no Studio table, dedicated resource type or DSH business data.

**Define APIs around resources.** For example, the console could create a protected single-writer volume through a proposed customer REST extension. Studio Service would mount it through the SDK. Infra enforces the same policy across entry points for any application. Opening Studio, selecting a size and upgrading remain Studio operations. See [choosing SDK or REST](infra/README.md#api).

<a id="image"></a>
## Image and runtime

Build our own OCI image from a pinned `eidolon_dev` revision with the DSH Host, Web client, Eidolon plugins, Playground, CLI, Skills, branding and pinned dependencies. Install the application under `/opt/eidolon` and mount user data at `/data`. Start the supported DSH Web profile. Users do not need to install an upstream distribution.

Prefer importing by digest through Infra's existing `Image.from_registry` path and record the Image ID usable in the workspace. Extract a general publishing capability only if the site cannot safely pull private images or needs site-wide sharing. Images contain software only. Check formats, stop writes and back up before migration. Preserve a recoverable original on failure. See [DSH builds and migrations](dsh/README.md#image) and [Infra image distribution](infra/README.md#image).

<a id="data"></a>
## Where data lives

Home and projects share an owner, retention policy and recovery requirements. A single non-ephemeral Volume v2 can be mounted, backed up and restored together, avoiding mismatched recovery points across two volumes. Separate directories support export but offer no volume-level access isolation. Only material needing separate authorization, delivery or execution goes into other volumes.

| Location | Retained contents |
| --- | --- |
| Studio Service storage | [Instance bindings](#service), user selections and recovery manifests. Infra retains native resource records, grants, usage and audit |
| `/data/home` on `studio-data` | Conversations, branches, attachments, drafts, annotations, tasks, approvals, schedules, Playground database, training orders, receipts, user settings, extensions and personal tools |
| `/data/projects` on the same volume | Repositories, uncommitted changes, datasets, uploads, notes, generated code and outputs, including hidden files and history |
| Authorized target environment or managed archive | Versioned inputs, models, checkpoints, reports, predictions and required logs for independent jobs. Transfer selected material only. Remote jobs cannot mount the personal volume |

**A saved or durably accepted item must remain readable with its references from another instance.** Show actual progress for unsynced drafts, uploads and unwritten streaming output. Memory, temporary directories, the container layer and rebuildable caches disappear with the instance. [The same save rules](dsh/README.md#save) cover new user content.

<a id="retention"></a>
## Reclamation, deletion and recovery

**Studio retains managed user originals until an authorized user explicitly deletes them.** Infra expiration targets ephemeral volumes. Existing named volumes can outlive a Sandbox and App. Retention requires no change to the reaper, artificial heartbeat, always-on container or Studio exemption. Inactive data still consumes storage.

| Event | Policy |
| --- | --- |
| Stop, idle expiry, timeout, node loss, resize or upgrade | Release the instance and retain the binding and original volume. A missing or mismatched volume requires recovery. Never substitute an empty namesake |
| Inactivity, revocation, quota exhaustion or downgrade | Suspend affected access or compute. Data has no idle expiry. Offer export, expansion or deliberate cleanup on capacity pressure without deleting old data automatically |
| Deleting an App, volume, environment, workspace or account | Destroying runtime resources cannot silently erase data. Affected originals require a separate impact review, export option, authorized confirmation and audit |
| Remote results, logs or external references expire | Save managed artifacts to protected long-term storage before temporary copies expire. Disclose limits and expiry risks for external material available only by reference |

Named volumes address routine reclamation. Full protection also needs [optional Infra deletion protection and exclusive writes](infra/README.md#retention), [independent backups](infra/README.md#backup) and [continuous DSH saving and crash recovery](dsh/README.md#storage). Both volume policies are proposed general enhancements. Mounts, final synchronization and root filesystem snapshots alone cannot provide these guarantees.

<a id="lifecycle"></a>
## Startup, shutdown and task recovery

| Action | Studio Service | Infra | DSH |
| --- | --- | --- | --- |
| Open or reconnect | Serialize per Studio and reuse running instances. Record resource IDs under the initial operation. Reconcile interrupted requests before proceeding. Never claim namesakes or recreate user data | Check grants, quotas, mounts and write rights. Refuse a new writer until the previous one is gone | Check volume, formats and plugins. Restore sessions and Playground database before accepting work |
| Graceful stop | Close admission, ask DSH to save, verify sync and terminate via SDK. Report failures and allow retries | Synchronize mounts, terminate and release the backend, recording resource state independently | Stop admission, checkpoint queues and work, drain writes and close databases |
| Idle, forced stop or failure | Request a graceful stop on app inactivity. Reconcile abnormal exits by instance ID and reject stale reports | Keep hard deadlines and general forced stops. Release resources and hand off write access independently | Save continuously and report activity. Recover from the last confirmed point and reconcile unknown outcomes |

For example, if Studio stops just after training submission, the remote function may have accepted the job before the browser received a call ID. On reopening, DSH looks up the original run using the order, submission identifier and remote receipt. Inconclusive evidence requires reconciliation without automatic resubmission. Stopping Studio, canceling a remote job and deleting data are separate actions. See [task recovery](dsh/README.md#tasks).

<a id="connect"></a>
## Sign-in and Connect authorization

**Sign-in, resource delegation and Sandbox port access are independent.** Initial setup needs a runtime grant. Users can browse history and edit files before connecting model or training resources.

| Direction | Preferred path |
| --- | --- |
| User → Studio Service | Enter from the console and prefer OIDC single sign-on. Studio maintains a short-lived session. Synchronized console logout requires coordinated logout or [general session handoff and rechecks](infra/README.md#browser) |
| Studio Service → Infra | Use a Runtime [OAuth Connect](infra/README.md#oauth) grant to manage instances in the dedicated restricted environment. Authorize Models and Compute separately as needed, excluding the personal volume |
| Browser → DSH | The browser uses the Studio domain only. Studio Service checks the session, holds the Sandbox Connect token and proxies HTTP and WebSockets through the Infra application router. The image ingress and [DSH authentication plugin](dsh/README.md#browser) verify the source |

Studio logout closes the affected browser connections. Revoking the Runtime grant stops proxy access and may leave Studio Service unable to stop the instance through the SDK. Users can still terminate it on the Infra tasks page. Revoking model or compute access affects those calls only. These actions preserve data and do not automatically cancel independent jobs. Reconcile original jobs after reauthorization.

<a id="capacity"></a>
## Compute selection and metering

Proposed defaults are a graceful stop after 30 minutes of application inactivity and an explicit 12-hour runtime request subject to the site limit. Users can accept the default size or choose an eligible alternative. The following sizes are illustrative.

| Size | CPU | Memory | Typical use |
| --- | --- | --- | --- |
| Standard (default) | 2 vCPU | 4 GiB | Conversations, editing and remote submissions |
| Enhanced | 4 vCPU | 8 GiB | Parallel tools and development |
| High memory | 4 vCPU | 16 GiB | Larger local datasets |

Studio Service defines sizes, defaults and choices, translating selections into CPU and memory requests and limits. [Infra enforces resource entitlements and quotas](infra/README.md#capacity), allowing paid access to larger sizes. Users can restart immediately or apply changes on the next start. Ask for a new choice when unavailable. Show separate runtime, GPU job, model and storage usage without estimating charges where pricing is unavailable.

<a id="review"></a>
## Decisions and conditions to verify

Existing primitives support evaluating on-demand instances and reattaching volumes. Prioritize general volume protection and writer handoff in Infra while keeping existing reclamation and Connect behavior. Extensions beyond the protocol follow customer OpenAPI and share resource services, authorization and audit. Studio neither accesses cluster, storage internals or Infra tables directly nor creates separate identity, queue, scheduling or billing systems.

The following conditions determine whether the proposal can deliver its guarantees. The evidence comes from repository code and test definitions. A live Studio deployment has yet to demonstrate them.

- After node changes, forced termination, network loss or delayed shutdown, **confirmed data remains intact with only one writer**. Deletion protection covers parents and managed artifacts. Recovery point and time objectives for independent backups remain open. See [Infra storage guarantees](infra/README.md#writer) and [DSH filesystem requirements](dsh/README.md#storage).
- Ordinary Connect, old instance URLs and alternative login plugins **cannot bypass managed access**. Bound the delay from revocation to closing existing connections and denying SDK calls. See [Infra authorization checks](infra/README.md#checks).
- A digest-pinned image starts in a real Sandbox with **command isolation intact**. Recovering training records, unsent work and orders does not repeat remote operations after lost responses. See [DSH recovery checks](dsh/README.md#checks).
