# Studio overlays and desktop runtime

English | [中文](README.zh.md)

[Brand and distribution](../README.md) · [Mac release](../macos/README.md) · [Inventory](../inventory/README.md)

## Summary

Generate Web, hosted and Mac inputs from one product definition. Use Cordis slots at runtime, overlay static assets and dictionaries before compilation and let a separate packager own release identity. **Verify updates, data isolation and plugin and Python delivery before release.** This is a design and verification plan.

## Table of contents

- [Three overlay layers](#overlay)
- [Nine desktop integration points](#budget)
- [1. Update ownership](#updates)
- [2. Data ownership](#data)
- [3. Plugin availability](#plugins)
- [Upstream sync and acceptance](#acceptance)

-----

<a id="overlay"></a>
## Three overlay layers

**Rename through display fields alone.** Put names, artwork and keyed copy in `eidolon/brand/`. Let `eidolon/distribution/` own the stable product key, channel, bundle ID, data key, version, update policy, endpoints, dependencies and patches. Compose product, channel and platform in order. Check the manifest version and reject unknown fields, collisions, paths outside allowed roots and mixed channels. The release machine supplies credentials. Store user theme, language and model choices separately.

**Use the existing profile first.** [Official branding](../../../../../packages/client/ui-brand-official/src/client/index.ts) gates the sidebar wordmark on official builds and always registers the whale. Add a separate Cordis package in `eidolon/packages/brand/`. Keep Studio visible after sign-out or Infra disablement. This example anticipates that package.

```yaml
- id: ui-brand-official
  disabled: true
- insert:
    - id: eidolon-brand
      name: '@eidolon-apps/dsh-brand'
```

Static composition with the [patch engine](../../../../../vendor/include/src/patch.ts) accepted this fragment without warnings for Web plus Infra and each of [development](../../../../dev/web.overlay.yml), hosted (when installed) and [desktop](../../../../../apps/desktop-host/cordis.patch.yml). Changing `name` on the original ID produced a mismatch and skipped the change. A `config` patch replaces the whole value. Preserve other fields. This check did not execute JS tags, resolve the new package or launch the UI. Install the patch once if supplied by `dsh.bundle`.

Register graphics and names at `sidebar.brand.mark`, `sidebar.brand.name` and `conversation.hero.brand.mark`. Limit `conversation.hero.headline` to the default standalone heading and `conversation.input.placeholder` to ordinary empty input. Delegate other cases with `next()`. Preserve Infra’s `conversation.hero.frame` and `conversation.hero.options`. Use `ctx.effect()` for cleanup and verify one contribution per slot after reload.

**Overlay before compilation.** Build an isolated tree from a pinned commit. Record asset paths, source hashes, target sizes and output hashes. Match copy once by package, file, locale, key, expected value and interpolation arguments. The [locale service](../../../../../packages/client/locale/src/client/index.ts) rejects duplicate namespace and language registrations. Give new copy a dedicated dictionary and transform existing keys structurally. Stop on missing or duplicate targets, lost variables or wrong image proportions. Review bundled languages and limit release languages if necessary.

**Assemble separately.** Set `DSH_CLIENT_TITLE=Eidolon Studio` for Web without a named profile. The [build environment](../../../../../scripts/client-build-environment.ts) fixes the official name, drops the local title override and rejects an unknown eidolon profile. Desktop [local packs](../../../../../apps/desktop/scripts/pack-local-packages.ts) and [official releases](../../../../../scripts/release/families.ts) check their own environments. Use one environment for Studio compilation, tarballs, records and verification. Record source, version, lockfile, plugins, asset and package hashes. Verify before signing. Never forge official records, weaken upstream gates or edit dist, ASAR or signed bundles after assembly.

<a id="budget"></a>
## Nine desktop integration points

Validate three runtime and six release decisions. **Nine counts responsibilities. Measure patched files in the prototype.** Reuse interfaces directly where possible. Aim to limit logic patches to the first three and orchestrate the last six from a dedicated packager.

| ID and inspection point | Studio action |
| --- | --- |
| 1 · [main.ts](../../../../../apps/desktop/src/main.ts) | Set paths before the first `userData` read. Parameterize About, protocol and update startup. Check ESM import side effects. |
| 2 · [project-manager.ts](../../../../../apps/desktop/src/project-manager.ts) | Use one built-in bundle list for new profiles, existing profiles and recovery. |
| 3 · [desktop-host](../../../../../apps/desktop-host/src/index.ts) | Check required paths, versions, skipped layers and effective patches before `runProfile`. |
| 4 · [package-target.ts](../../../../../apps/desktop/scripts/package-target.ts) | Separate Studio identity from signing mode in the build driver. |
| 5 · [prepare-package-set.ts](../../../../../apps/desktop/scripts/prepare-package-set.ts) | Include two product packages and dependencies alongside dsh and desktop-host. |
| 6 · [prepare-dsh.ts](../../../../../apps/desktop/scripts/prepare-dsh.ts) | Verify immutable installation, actual files, helper selection and pre-signing smoke tests. |
| 7 · [Packaging environment](../../../../../apps/desktop/scripts/desktop-package-environment.mjs) | Resolve keychain or p12 and manual or automatic update settings independently. |
| 8 · [Builder config](../../../../../apps/desktop/scripts/electron-builder-config.mjs) | Generate names, protocol, assets, permissions and update metadata. |
| 9 · [package-macos.ts](../../../../../apps/desktop/scripts/package-macos.ts) | Own output paths, signing and notarization. Isolate upstream publishing and version discovery. |

Artwork, HTML, dictionaries and small view overrides such as the whale tail and fallback art count separately. Avoid copying the main process or packager. Reassess a patch after two consecutive manual rewrites and consider a generic interface preserving defaults. Keep the agent loop, Session format, SDKs, package scopes and vendor unchanged.

<a id="updates"></a>
## 1. Update ownership

**Default to manual installation. Enable automatic updates separately.** The [production source](../../../../../apps/desktop-publisher/src/desktop-auto-update-environment.mjs) points to `download.deepseek.com`. [Policy selection](../../../../../apps/desktop/scripts/desktop-policy-environment.mjs), signed preflight, builder and Mac archiving expect update configuration. Missing variables fail. Separate signing from update selection for Studio and keep DSH checks intact.

1. `manual` ships a signed and notarized DMG only. Omit the feed, polling, policy login, mandatory dialogs and downloads. Show the version and manual instructions. Test offline startup, check actions and restart for zero upstream update requests. Reject unknown modes at build time.
2. `managed` requires owned HTTPS downloads, update metadata and minimum-version policy. Isolate product, channel and architecture. Increment Studio versions independently, record the DSH compatibility version and preserve [core package checks](../../../../../apps/desktop/src/core-package-set.ts). Align app version, filenames, ZIP, digests, metadata and policy. Never derive Studio versions from upstream releases.
3. Upload immutable artifacts, read back and verify size, digest, signer, bundle ID and version. Switch channel metadata atomically before raising minimum versions. Clients recheck downloads and reject cross-channel packages, downgrades, unexpected signers and origins. On outage show status, back off and retain the working release and valid policy. Never fall back to DSH.
4. Persist drafts and submitted job IDs. Check local writes and active work and request confirmation before restart. Resume remote status by ID. Pause distribution on failure, keep diagnostics and issue a higher fixed version. Block automatic binary rollback after a data migration.

After the brand patch, disable `desktop-product-telemetry` and `product-analytics`. Disable `remote-config` on Desktop only. Static checks confirmed the disabled rows in all three compositions. Verify actual outgoing traffic separately. Also review [remote configuration](../../../../../packages/boot/remote-config/src/config.ts), [analytics](../../../../../packages/host/product-telemetry-otel/src/index.ts), feedback, help and log uploads. Disable unowned destinations and inspect traffic. Test provider calls and authorized Infra calls separately to preserve user-selected services.

<a id="data"></a>
## 2. Data ownership

**Choose one data root before any I/O.** The [main process](../../../../../apps/desktop/src/main.ts) reads its locale cache on module load. [Desktop paths](../../../../../apps/desktop/src/paths.ts) use a [shared default root](../../../../../packages/util/home-paths/src/index.ts). Have the Electron bootstrap read the immutable manifest, select paths and verify access before importing main. Fail visibly if storage is unavailable. Never revert to defaults.

| Scope | Proposed stable values and rules |
| --- | --- |
| Device and app | `live.eidolon.studio`, `~/Library/Application Support/live.eidolon.studio`. Isolate `userData`, `sessionData`, logs, crash reports, update cache, keychain service and instance lock. Give preview its own `.preview` identity and directories. |
| Host and plugins | Set `DSH_HOME=~/.eidolon-studio` and put `DSH_AGENTS_HOME` beneath it. Set `EIDOLON_HOME` to its `eidolon-infra` subdirectory. Pass expanded absolute paths. Use `~/.eidolon-studio-preview` for preview. Check login shell, layered environment and subprocesses preserve them. |
| External entry | Omit `dsh://` in builder, runtime registration and handlers. If callbacks become necessary, reserve a product scheme and verify origin, state, expiration and single use. Keep internal `dsh-app`. Leave system `dsh` and Infra’s `eidolon` commands intact. |

Hosted volumes retain `/data` under the [hosted design](../../README.md#data). Do not auto-link desktop, development, legacy Eidolon or `~/.dsh`. Preserve data on removal. Limit explicit cleanup to owned product and channel roots and reject symlink escapes. Future opt-in imports require quiescing writers, locking, a consistent snapshot, migration and validation of a copy and atomic activation. Preserve originals on failure and reauthorize credentials. Never copy a live SQLite database directly.

<a id="plugins"></a>
## 3. Plugin availability

**Sign required packages with the app and keep user settings separate.** [Profile resolution](../../../../../packages/boot/app-boot/src/profile.ts) checks the installation first and then the user directory. Unloadable bundles can enter `skippedBundles`. Inserting a name into YAML alone cannot guarantee delivery.

1. Pin DSH, branding, Infra, Python, architecture and lockfile versions. Build a read-only closure with paths and digests. Retain Web and desktop-host, add brand and Infra, then apply allowed user layers. Keep the `dsh` profile launch. Require exactly one copy of each required bundle under the signed root and reject conflicting overrides.
2. Share the manifest for creation, upgrade and repair. Under the profile lock, apply idempotent versioned changes and back up user patches. Disable third-party extensions first in recovery. Offer local diagnosis and repair for damaged product layers. Avoid fallback whales and unknown downloads. Extend readiness checks in the [hosted runtime](../../README.md#image).
3. The [Infra CLI](../../../../packages/infra/src/cli.ts) hashes its wheel and lockfile, considers `DSH_PRIMARY_RUNTIME` and PATH and still uses the package index on first install. The environment location also affects [credentials](../../../../packages/infra/python/eidolon_cli/site.py). Pin bundled Python and ship offline arm64 wheels, lockfile, CLI wheel and scripts at real read-only paths outside ASAR. Disable package indexes throughout installation. Verify dependency hashes, ABI, native signatures and imports.
4. Key environments by interpreter, ABI, architecture, app path and dependency digest. Lock and create in place. Atomically publish a ready marker after probes pass. Virtual environments contain absolute paths. Rebuild only incomplete owned directories after interruption and retain the previous environment until unused. Disable training and offer retry on corruption or disk exhaustion. Keep conversation viewing where possible. Query uncertain jobs by ID without automatic resubmission.

<a id="acceptance"></a>
## Upstream sync and acceptance

**Count checkout changes and build changes separately.** Relative to the DSH 0.4.0-alpha.1 base, the branch used for Preview 0.2.0 already changed 19 hand-written client sources for chat navigation, message context and workspace display. Desktop distribution leaves the upstream checkout unchanged. Its 60 build overrides cover 17 images, 17 locale files, six branding and Web files, 12 desktop files, six settings and model picker files and two model adapters.

[Workbench overlays](../../../../distribution/workbench.mjs) depend on upstream implementations of first run, settings and credential resolution. Preview exposes connection state through a host global and replaces the welcome component. Check the original component diff on upgrade. A unique text match cannot detect changes in surrounding behavior. Prefer Cordis services and explicit registration points when these interfaces become available.

| Case | Required evidence |
| --- | --- |
| Each sync | Build stock DSH and Studio from one revision. Save diffs, hit counts, package hashes and exceptions. Require rejection of missing keys, duplicate registrations, placeholder changes, wrong channels and missing bundles. |
| UI | Use keyless replay and component tests for sign-in states, empty and resumed sessions, collapsed and narrow layouts, themes, accessibility, approval, model selection and Playground reuse. Inspect initial paint and errors. Exclude real providers, licenses, diagnostics and user content. |
| Two versions and coexistence | Create sessions in DSH, existing Eidolon, stable Studio and preview. Update, restart, repair and remove one. Check other directories, sign-ins, protocols and locks. Simulate offline, wrong signer, stale release and foreign feed. |
| Clean Mac | Launch offline from Finder without global Python, Node or pnpm dependencies. Exercise CLI, a local script and recovery. Reconnect to a test site and verify one authorized job, status recovery and one charge. Record redacted logs and network destinations. |
