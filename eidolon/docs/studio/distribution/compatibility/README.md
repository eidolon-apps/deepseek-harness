# Studio and upstream DSH

English | [中文](README.zh.md)

[Distribution](../README.md) · [Local builds](../implementation/README.md) · [First run](../connect/README.md)

## Summary

**Preview 0.3.0 uses upstream DSH 0.4.0-alpha.1 sources.** The [build check](../../../../distribution/compatibility.mjs) compares tracked files under `apps`, `packages`, `scripts`, `vendor`, `native` and `python` with the [pinned base](../../../../distribution/upstream.json). Packaging still adapts 35 upstream files in a private copy.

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
2. [Provider selection](../../../../brand/cordis.patch.yml) uses existing model settings and ordinary providers with dedicated accounts and routes disabled. Shared models stay in a separate experiment.
3. The bundled plugin uses `plugins.item`, `connector.account` and `plugins.detail.section` for [compute settings](../../../../packages/infra/src/client/Settings.tsx). Separate installs keep `plugins.bundle.settings`. Both use the same permissions, state and login.

<a id="sync"></a>
## Merging upstream

Counting each path once, overlays fell from 60 to 35, with eight icons, three Web or profile files, 15 dictionaries, four UI components and five desktop or host runtime files. Deployed manifests and Computer Use switches are counted separately. There are no `packages/llm` overlays. The plugin recognizes its bundled CLI without build-time edits.

After merging, run `pnpm -C eidolon run check:studio-upstream`. Review the new version, base and input changes before editing the inventory. No script accepts new hashes automatically. Before compilation the build rechecks actual paths and first input hashes. Retain `compatibility.json` and `overlay.json` and repeat the [checks](../implementation/README.md#checks).
