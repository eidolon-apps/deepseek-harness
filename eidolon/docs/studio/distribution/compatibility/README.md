# Studio and upstream DSH

English | [中文](README.zh.md)

[Distribution](../README.md) · [Local builds](../implementation/README.md) · [First run](../connect/README.md)

## Summary

**Preview 0.3.0 uses upstream DSH 0.4.0-alpha.1 sources.** The [build check](../../../../distribution/compatibility.mjs) compares tracked files under `apps`, `packages`, `scripts`, `vendor`, `native` and `python` with the [pinned base](../../../../distribution/upstream.json). Packaging still adapts 34 upstream files in a private copy.

## Table of contents

- [The original 19 files](#files)
- [Three desktop decisions](#desktop)
- [Merging upstream](#sync)

-----

<a id="files"></a>
## The original 19 files

Paths below start at `packages/client/ui-chat/src/client` or `packages/client/ui-conversation/src/client`. Both packages use upstream code, including their corresponding tests, documentation, generator and slot catalog.

| Package | Files | Action |
| --- | --- | --- |
| ui-chat | `apply.ts`, `index.ts`, `contract/navigation.ts`, `contract/slots.ts` | Drop the branch-specific `chatNavigation` service and exports. Link chat nodes to training records. |
| ui-chat | `chat/ChatView.tsx`, `chat/MessageItem.tsx`, `chat/searchable-hidden.ts` | Drop location markers and message context. The plugin registers [user text rules](../../../../packages/infra/src/client/index.ts) to recognize references. |
| ui-chat | `chat/use-chat-navigation.ts`, `chat/use-chat-scroll.ts`, `chat/use-chat-viewport.ts` | Leave scrolling, pagination and virtualization to DSH. The plugin opens the relevant training record from a chat result. |
| ui-conversation | `conversation/assembly.ts`, `conversation/message-context.ts`, `index.ts`, `input/hub.ts` | Remove custom message context propagation. Use public event and user text registrations. |
| ui-conversation | `contract/input.ts`, `input/facade.ts` | Remove `hasQuotes`. Use the [public input state](../../../../../packages/client/ui-conversation/src/client/contract/input.ts). Draft text alone cannot identify existing quotes. |
| ui-conversation | `skeleton/ConversationContent.tsx`, `skeleton/EmptyHero.tsx`, `skeleton/HeroShell.module.css` | Keep workspace selection visible. Remove the wrapper and hiding rule. Add Playground via `conversation.hero.options`. |

**Capability change.** Chat results can open training records. There is no public API to scroll back from a record to an arbitrary virtualized event. Restoring reverse navigation would require upstream support for paging, cancellation and confirmed destinations. Plugins using the old branch APIs need an upgrade alongside Studio.

<a id="desktop"></a>
## Three desktop decisions

1. [First run](../../../../brand/client.js) registers `settings.onboarding`. Desktop owns startup, credential recovery notices and the durable marker. The welcome dialog shares the workspace window.
2. [Provider selection](../../../../brand/cordis.patch.yml) uses existing model settings and ordinary providers with dedicated accounts and routes disabled. Studio offers no shared models.
3. The bundled plugin uses `plugins.item`, `connector.account` and `plugins.detail.section` for [compute settings](../../../../packages/infra/src/client/Settings.tsx). Separate installs keep `plugins.bundle.settings`. Both use the same permissions, state and login.

**Brand and version.** The [brand plugin](../../../../brand/client.js) supplies the sidebar and home marks. LiveShare keeps its viewer name and link. The version row reuses the General settings entry ID `current-version` and dictionary at priority `-1`. Removing the plugin restores upstream entries and can reveal the default mark. Protocol and compatibility checks still use the engine version.

**Desktop startup.** The [Studio entry](../../../../distribution/studio.mjs) selects the compute directory before the login shell runs. Each Host receives the pinned `EIDOLON_HOME` and selected plugin directory after merging the shell environment. DSH owns preparation, teardown and cancellation. Studio retries once after a failed trial Host start unless the app is quitting. Client confirmation follows Host startup.

**Fixed entries.** Packaging reads [one list](../../../../distribution/product.mjs) from the bundled patches: entries the brand turns off and entries the two plugins add. `remote-config` joins it on Desktop. The plugin manager refuses to switch these entries or the two bundles. Startup rejects a profile that switches or replaces one. Settings saved for a disabled entry have no effect and do not stop startup.

<a id="sync"></a>
## Merging upstream

Counting each path once, overlays fell from 60 to 34, with eight icons, three Web or profile files, 15 dictionaries, two UI components, four desktop or host runtime files and two plugin manager files. Deployed manifests and Computer Use switches are counted separately. There are no `packages/llm` overlays. The plugin recognizes its bundled CLI without build-time edits.

| Remaining source overlays | Responsibilities outside current plugin APIs |
| --- | --- |
| `boot-page.ts`, `RunningWhaleTail.tsx` | The boot mark precedes plugin activation. The running indicator imports its graphic directly. |
| `main.ts`, `preload-app.ts` | Native windows, menus, protocols, startup order and trusted document IPC. |
| `project-manager.ts`, `desktop-host/src/index.ts` | Required bundles during initialization and recovery, source checks before loading and service readiness after startup. |
| `plugin-manager/src/index.ts`, `plugin-manager/src/tools.ts` | Refusal to switch entries whose state Studio fixes, whether the request comes from the plugin page or an Agent. |

After merging, run `pnpm -C eidolon run check:studio-upstream`. Review the new version, base and input changes before editing the inventory. No script accepts new hashes automatically. Before compilation the build rechecks actual paths and first input hashes. Retain `compatibility.json` and `overlay.json` and repeat the [checks](../implementation/README.md#checks).
