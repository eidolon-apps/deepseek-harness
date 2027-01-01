# Packaging and signing Eidolon Studio for macOS

English | [中文](README.zh.md)

[Brand and distribution](../README.md) · [Updates, data and plugins](../architecture/README.md) · [Upstream packaging](../../../../../apps/desktop/packaging/README.md)

## Summary

Target **Apple silicon with a Developer ID signed and notarized DMG outside the Mac App Store**. This Mac has a valid signing identity and notarization history. Reuse appears feasible under the same team and entitlements. Studio still needs an independent identifier, packaging configuration, signature checks and device tests. This page records preflight results and a plan. No Studio package has been built or submitted.

## Table of contents

- [Apple requirements](#apple)
- [Local preflight](#preflight)
- [Reuse from eidolon_ops](#ops)
- [DSH integration](#packaging)
- [Signing through installation](#release)

-----

<a id="apple"></a>
## Apple requirements

| Condition | Action for this release |
| --- | --- |
| Same Apple Developer team, valid certificate, direct DMG | Expect to reuse Developer ID Application and notarization credentials. No separate membership, store listing or Developer ID Installer is expected. The latter signs installer packages. See [Apple certificate guidance](https://developer.apple.com/help/account/certificates/create-developer-id-certificates). |
| New identity | Reserve `live.eidolon.studio` and `live.eidolon.studio.preview`. Check team identifiers, local collisions and domain ownership before release. Existing Eidolon uses `live.eidolon.desktop`. The proposed IDs have not been checked or registered in the developer portal. |
| Keep [current entitlements](../../../../../apps/desktop/scripts/macos-entitlements.plist) | Current direct distribution appears to need no separate provisioning profile. Review JIT, executable memory, library validation exceptions and audio input per component. Recheck explicit App ID, capabilities and profiles for push, iCloud, shared keychain groups or store distribution. See [Apple TN3125](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles). |
| Reassessment triggers | If signing fails, a certificate expires or the team changes, check authorized backups and identities before requesting another certificate. Reconfigure invalid notarization credentials. Notarize each release. See [Apple’s notarization guide](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). |

<a id="preflight"></a>
## Local preflight

This snapshot needs refreshing before release. No private keys were exported, keychains edited, developer accounts changed or builds uploaded.

| Check | Result and limit |
| --- | --- |
| Machine and tools | arm64, macOS 27.2.1, Xcode 27.3, `notarytool` and `stapler` present. pnpm 11.28.5. Node 24.22.2 is below the [root manifest](../../../../../package.json) requirement of `^24.22.3` or `>=26.13.1`. Select a supported version for release. |
| Signing and notarization | The one valid Developer ID Application identity in the keychain matches the signing team of the installed Eidolon.app. `notarytool history` authenticated with profile `eidolon` and returned an accepted Eidolon submission. Signing access and a matching signing and notarization team still require a Studio trial. |
| Upstream preflight | `pnpm run package:desktop:mac:arm64:unsigned --check` passed for DSH 0.4.0-alpha.1. It checks local configuration and tools only. Signing, notarization, a full build and installation are untested. |
| Release configuration | No `apps/desktop/.env.macos` found and `DSH_PACKAGING_PRESET` unset in this environment. No p12 contents or passwords inspected. The stock signed command still needs setup. |

<a id="ops"></a>
## Reuse from eidolon_ops

The reference checkout is `~/ai/eidolon/eidolon_ops/`. Reuse machine credentials and verification steps. Studio builds must work without that checkout.

| Reference | What to reuse |
| --- | --- |
| `gui/electron-builder.config.cjs`, `src/eidolon_ops/mac_release.py` | Versioned inputs, arm64 DMG and offline Python preparation. Use Studio’s Electron runtime, identity, data, release source and plugins. Omit Ops hardware services. |
| `gui/src/main/packaging.cjs`, `src/eidolon_ops/release_signing.py` | Store names and paths only. Select by certificate fingerprint, extract team, sign nested Mach-O and verify timestamps and Hardened Runtime. |
| `gui/src/services/release_packer.py`, `gui/README.md` | Separate packaging and notarization. Wait for Accepted and fetch logs on failure. Assess Gatekeeper after stapling, recompute digests and keep redacted results. Assign one notarization owner per artifact to avoid duplicate builder submissions. |

<a id="packaging"></a>
## DSH integration

**Prefer the local keychain.** Select one valid identity from the allowed keychain, check its fingerprint, team and signing access and pass it to builder and verification. Limit signing inputs to the child processes that need them. Stop on missing or ambiguous matches. This needs a Studio adapter and avoids exporting a private key for a local build.

The stock [environment check](../../../../../apps/desktop/scripts/desktop-package-environment.mjs) requires `CSC_LINK` to identify a readable p12 file and an explicit `CSC_KEY_PASSWORD`. A [temporary keychain](../../../../../apps/desktop/scripts/macos-signing-keychain.mjs) imports it and cleans up. A dedicated builder with a managed p12 can use this path. `APPLE_KEYCHAIN_PROFILE` authenticates notarization alone. Stock packaging selects platform files or a preset and filters ambient values. Shell exports alone cannot switch products.

| [Release inputs](../../../../../apps/desktop/scripts/desktop-release-environment.mjs) | Studio mapping |
| --- | --- |
| `DSH_DESKTOP_APP_ID` | From the channel manifest. Unsigned preflight defaults to `com.deepseek.harness`. Override it even for Studio test builds. |
| `DSH_DESKTOP_MACOS_SIGNING_IDENTITY` | Exact certificate name without the `Developer ID Application: ` prefix. Retain parentheses and team. Resolve the Ops SHA-1 to a name first. |
| `DSH_DESKTOP_MACOS_TEAM_ID` | Ten-character team ID from the same identity. Verify [Authority and TeamIdentifier](../../../../../apps/desktop/scripts/verify-macos-signature.mjs) after signing. |
| `APPLE_KEYCHAIN_PROFILE` | Reuse `eidolon`. Select exactly one method among keychain profile, API key tuple and Apple ID credentials. Retain secrets in the keychain or builder secret store. |

Consider excluding Computer Use from the first release. Its [native identifier](../../../../../packages/computer-use/cua-macos/native/Info.plist) is `com.deepseek.harness.computer-use`. [Preparation](../../../../../apps/desktop/scripts/prepare-dsh.ts) checks for the helper. Exclusion must cover dependencies, profile, unpack list and required files. Assert absence in the package. If retained, give it a separate ID, name and icon. Sign it first and test Accessibility and Screen Recording permissions. Local development certificates are for source debugging only.

<a id="release"></a>
## Signing through installation

1. Pin the Studio version, DSH commit, tools, arm64 packages, branding and plugins. Build cleanly and test [all three mechanisms](../architecture/README.md#updates). Align [builder](../../../../../apps/desktop/scripts/electron-builder-config.mjs), [output paths](../../../../../apps/desktop/scripts/desktop-build-paths.mjs) and [Mac archiving](../../../../../apps/desktop/scripts/package-macos.ts) on `Eidolon Studio.app` and versioned artifacts. Check for inherited `DeepSeek Harness.app`.
2. Sign native modules, Python, helpers, frameworks and the app inside out. Verify arm64, timestamps, entitlements, team and bundle ID. Run `codesign --verify --deep --strict` recursively. Smoke-test commands with a read-only installation.
3. For manual installation, sign the DMG and use `xcrun notarytool submit` with the verified profile and `--wait`. Continue only on Accepted. Keep submission ID and redacted logs on failure. Query uncertain outcomes. Run `xcrun stapler staple` and `xcrun stapler validate` on the DMG. For ZIP distribution, notarize and staple the app before making the final ZIP. ZIP files cannot carry staples. [Apple custom notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/)
4. Assess image opening and app execution with `spctl` and confirm Notarized Developer ID. Recompute SHA-256 and size after stapling. For managed updates also verify ZIP, blockmap and feed digests. Record version, commit, team, ticket status and verification results for release approval.
5. Install a quarantined download under a clean account. Launch offline, restart and upgrade in place. Check Finder, Dock, welcome, microphone prompt, model sign-in and Infra grants, offline scripts, job recovery, removal and coexistence. Require these results before declaring distribution readiness.
