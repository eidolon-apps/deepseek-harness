# Local Eidolon Studio Preview

English | [中文](README.zh.md)

[Brand plan](../README.md) · [Design and acceptance](../architecture/README.md) · [Signing setup](../macos/README.md) · [Welcome and Connect](../connect/README.md)

## Summary

**Preview 0.2.0 targets Apple silicon.** Install app updates manually. Each app includes a baseline Infra plugin. Opening the Playground for the first time requires no Python package downloads. Remote sign-in, inference and training still require the relevant services and authorization.

## Table of contents

- [Build on a Mac](#build)
- [Three runtime decisions](#runtime)
- [Independent Infra upgrades](#updates)
- [Overlay and verification scope](#checks)

-----

<a id="build"></a>
## Build on a Mac

Use an arm64 Mac with Xcode Command Line Tools, the required Node release and headers, pnpm, uv, temporary space on the same APFS volume and a Developer ID Application identity with its private key in the login keychain. Set `STUDIO_CERTIFICATE` to its fingerprint if several match. Signing requests an Apple timestamp. The script never submits a notarization request or publishes a release.

Run from the repository root. Use the first four lines on initial setup or after updating DSH to match the [Desktop cache](../../../../../apps/desktop/scripts/prepare-runtime.ts) to the current engine. Repeat the final command for subsequent builds. Set `UV_OFFLINE=1` when dependencies are cached.

```sh
pnpm install --frozen-lockfile
pnpm -C eidolon install --frozen-lockfile
pnpm run build:artifacts
pnpm -C apps/desktop run prepare:runtime
pnpm -C eidolon run package:studio:mac
```

The [build script](../../../../distribution/mac.sh) prints its temporary directory and writes the DMG, `SHA256SUMS`, `overlay.json`, `signed.json` and `studio-components.json` under `.artifacts/studio/`. A repeated name gets a new subdirectory. Open the image and drag the app into Applications. Other Macs may block this locally signed, unnotarized package. Keep the previous app for manual recovery and quit before replacing it.

<a id="runtime"></a>
## Three runtime decisions

| Decision | Preview behavior |
| --- | --- |
| Updates | The [product definition](../../../../brand/product.json) accepts manual updates only. The [entry point](../../../../distribution/bootstrap.mjs) rejects automatic update configuration. The build removes update menus, scheduled checks, upstream remote configuration and product telemetry. It registers neither `dsh://` nor a global `dsh` command. |
| Isolation | Before loading the main process, Studio selects `live.eidolon.studio.preview` and dedicated Application Support, log and browser directories. Sessions and configuration use `~/.eidolon-studio-preview`. Agents and Infra use its `agents` and `eidolon-infra` children. Stable uses `live.eidolon.studio` and `~/.eidolon-studio`. A display rename leaves data in place. |
| Bundled components | [Assembly](../../../../distribution/tree.mjs) supplies the brand and baseline Infra plugin. Desktop restores required profile entries and rejects duplicate or substituted layers and patches targeting protected entries. Startup checks [component versions and entry digests](../../../../distribution/receipt.mjs). The [CLI](../../../../distribution/infra.mjs) uses the included interpreter and read-only dependencies installed against locked hashes. It remains relocatable. Reinstall a damaged package. |

<a id="updates"></a>
## Independent Infra upgrades

The packager can embed an [independent update policy](../infra-updates/README.md) with a fixed manifest URL and public key. Without a policy the app stays on its bundled release. The compute service URL never selects plugin code. Run `pnpm -C eidolon run test:studio:upgrade` to exercise upgrades, compatibility and rollback locally.

<a id="checks"></a>
## Overlay and verification scope

[Isolated builds](../../../../distribution/stage.sh) read tracked DSH files from the current working tree, selected Eidolon inputs and installed dependencies. The commit identifies the base revision. Reproduce a release from a clean checkout. The [overlay](../../../../distribution/overlay.mjs) changes assets, dictionaries and desktop integration code. The [brand plugin](../../../../brand/cordis.patch.yml) supplies the mark and wordmark through slots. Keep real provider names, sign-in labels, technical identifiers and open-source notices.

The 0.2.0 overlay report covers 60 unique upstream files and three Eidolon files, with 198 structured substitutions across 15 dictionaries. Separate steps handle specific copy in the same files, Infra build adaptations, deployed dependency manifests and Computer Use switches. No upstream source file changes in the checkout. After upstream changes, review digests and diffs, update anchors and repeat verification.

Run `pnpm -C eidolon run test:distribution` for channels, patch composition, upstream matches, conflicting layers and damaged components. Packaging runs compile checks, signature verification, DMG verification and a [read-only mount test](../../../../distribution/smoke.mjs). The latter uses an empty directory to check arm64 Node and Python, the CLI, Modal imports, local computation and rejection without authorization.

Set `STUDIO_WORK` to the printed build directory. With the workspace Playwright Chromium installed, run `node eidolon/distribution/replay.mjs "$STUDIO_WORK"` for [recorded sessions](../../../../distribution/replay.mjs) covering the English headline, composer and running status. The command temporarily substitutes expected output in the isolated copy and leaves the recorded sessions unchanged.

Run `node eidolon/distribution/probe.mjs "$STUDIO_WORK"`. The probe starts the signed app with `--studio-isolated-preview`, verifies temporary data paths and captures the welcome screen, branding, Playground, manual updates, color schemes and narrow layout. `STUDIO_PROBE_ENTRY` defaults to `connect-infra` for local authorization, chat and revocation checks. Set it to `configure-models` or `skip-key` for the other entry points.

This delivery covers macOS arm64 only. Existing Web development and hosted builds remain unchanged. The Computer Use helper is excluded. Before external release, verify the live site and authorized jobs, upgrades and rollback, clean-machine installation, additional languages and notarization.
