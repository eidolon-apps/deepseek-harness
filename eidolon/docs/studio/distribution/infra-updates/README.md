# Independent Eidolon Infra updates

English | [中文](README.zh.md)

[Local Preview](../implementation/README.md) · [Brand and distribution](../README.md)

## Summary

**Every Studio package includes a working Infra plugin.** New builds can pin a plugin feed and an Ed25519 public key. Without a policy, Studio uses only the bundled copy and makes no feed requests. The original 0.1.0 DMG predates the updater. Initial enrollment requires installing a configured Studio build. App updates remain manual.

## Table of contents

- [Repeat the local test](#lab)
- [Version selection and recovery](#activation)
- [Configure a release channel](#channel)
- [Prepare a release](#release)
- [Troubleshooting](#diagnostics)

-----

<a id="lab"></a>
## Repeat the local test

Run the first command from the repository root for offline unit tests. The second requires the [Mac build prerequisites](../implementation/README.md#build) and a graphical session. Set `UV_OFFLINE=1` when Python dependencies are cached.

```sh
pnpm -C eidolon run test:distribution
pnpm -C eidolon run test:studio:upgrade
```

The [simulated service](../../../../distribution/updates/lab.mjs) listens only on loopback. The test uses a temporary key, an isolated profile and the assembled Electron app. It checks host activation records, renderer versions, the skills beside the running code, readiness and Playground access. Each run saves `results.json` and screenshots under `.artifacts/studio/upgrade.*/`. Test packages cannot enter release signing. No live compute site or training job is required.

| Launch | Input | Expected result |
| --- | --- | --- |
| 1 | Valid 0.1.1 | Bundled 0.1.0 stays active. Stage the new version. |
| 2 | 0.1.2 requires Studio 99 | Host and renderer confirm 0.1.1. Decline the incompatible download. |
| 3–4 | Altered signed content and corrupted artifact | Reject before fetching and before extraction respectively. Keep 0.1.1. |
| 5–6 | Correctly signed 0.1.5 throwing on startup | Stage, then fail trial and restart 0.1.1 within the same app process. Open the Playground. |
| 7–9 | Fixed 0.1.6, offline startup and local cache corruption | Stage, then activate 0.1.6 offline. Detect damage on the next launch and recover 0.1.1 offline. |

<a id="activation"></a>
## Version selection and recovery

The [controller](../../../../distribution/updates/manager.mjs) runs in the main process holding the app instance lock. It checks once asynchronously after startup with a 12-second timeout and no redirects. Manifests are limited to 16 KiB. The signature covers version, sequence, expiry, channel, compatibility, size and digest. Both version and sequence must increase. Fetch `<sha256>.json` beside the manifest, up to 16 MiB. The `serverUrl` setting selects only the compute site.

The [verifier](../../../../distribution/updates/release.mjs) checks Studio and DSH ranges, OS, architecture, Node, Python and a digest of bundled interfaces and dependencies. Only Host, Client, locales, training scripts, skill documents and client notices are portable. Skills name the tools of their own plugin version, so every release must carry both. Studio owns the CLI, native libraries, dependency graph, loader configuration and branding. Dependency or protocol changes require a new host build.

After validating every file, write the immutable artifact and atomically rename the pending state into place. Verify again on restart and construct a fresh [installation view](../../../../distribution/updates/layout.mjs). Keep the app’s original DSH entry point and link branding and shared dependencies to signed resources. Running tasks never switch code in place.

The host trial has a 45-second limit. Stop a failed host before retrying once with the old version. The renderer acknowledges the version after plugin registration. Missing acknowledgement within 45 seconds, early exit or interruption restores the last healthy release on the next launch. A confirmed version remains usable offline after manifest expiry, with signature, compatibility and digest rechecked each launch. Damaged caches fall back to the previous healthy release and ultimately to the bundled copy. Rollback never restores user data or resubmits work.

<a id="channel"></a>
## Configure a release channel

On the build machine prepare a JSON file with numeric `schema` 1, `channel`, `manifestUrl` and `publicKey`. Match the channel to the product. An example feed is `https://updates.example.invalid/studio/infra/preview/manifest.json`. Use a public key in SPKI PEM format. Separate keys and directories by channel. Release builds accept HTTPS only. Set `STUDIO_INFRA_POLICY_FILE` to this file before packaging. Only public settings enter the build. Changing the trust root requires a new app.

```sh
STUDIO_INFRA_POLICY_FILE="$POLICY" pnpm -C eidolon run package:studio:mac
```

<a id="release"></a>
## Prepare a release

Compile Infra separately and increase its three-part version. Point `APP` at the target Studio app and `INFRA` at the compiled package. Set `KEY` to a protected Ed25519 private key file outside both the repository and the feed. Set `FEED` to the local output directory. Supply an increasing per-channel `SEQUENCE` and a timezone-qualified expiry in `EXPIRES`.

```sh
node eidolon/distribution/updates/publish.mjs \
  --resources "$APP/Contents/Resources" --package "$INFRA" \
  --key "$KEY" --out "$FEED" --sequence "$SEQUENCE" --expires "$EXPIRES"
```

The [release tool](../../../../distribution/updates/publish.mjs) writes local files only. It stops if the package needs another CLI, dependency or loader configuration than the target app, or if a skill folder holds a file other than Markdown. It defaults to exact Studio and DSH versions. Set `--studio` and `--engine` ranges after cross-version testing. Deploy the digest-named file first and `manifest.json` last. To withdraw an accepted release, reissue verified code with a higher version and sequence.

<a id="diagnostics"></a>
## Troubleshooting

Preview stores update state under `~/Library/Application Support/live.eidolon.studio.preview/infra-updates/`. Read `status.json` for the running version, latest result and failure reason. The `state.json` file holds the highest accepted sequence, version floor, pending, trial, active and previous releases. Unreadable state disables fetching and starts the bundled copy, retaining the file for diagnosis. Test builds use a temporary directory instead.
