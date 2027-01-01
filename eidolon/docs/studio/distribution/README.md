# Eidolon Studio branding and macOS distribution

English | [中文](README.zh.md)

[Product charter](../../README.md) · [Hosted architecture](../README.md) · [Implementation](architecture/README.md) · [macOS packaging](macos/README.md) · [Inventory](inventory/README.md)

## Summary

**Eidolon Studio is the product name. Vibe Training describes the workflow.** The [local Mac Preview](implementation/README.md) implements the three runtime decisions with an isolated build under `eidolon/`. The plan below covers the shared brand across browser, hosted workspace and Mac. Estimates cover Apple silicon and reflect DSH 0.4.0-alpha.1 and the Eidolon working tree on 2027-01-01.

## Table of contents

- [Names and artwork](#brand)
- [Copy by surface](#copy)
- [Changes by entry point](#surfaces)
- [DSH source impact](#cost)
- [Effort and delivery order](#delivery)

-----

<a id="brand"></a>
## Names and artwork

![Eidolon Studio](assets/studio-mark.svg)

[Transparent mark](assets/studio-mark.svg) · [1024 px app icon study](assets/studio-tile.svg)

The three segments follow the Eidolon family. The violet `#6746df` V refers to Vibe Training and the right stroke suggests a check mark. Keep the Infra mark and existing success, warning and failure colors. Inspect segment separation at 16 px, use 24 px in the sidebar and 34 px on the home screen. Use a light monochrome variant on dark backgrounds. Export the Dock icon with safe margins and check masking and small sizes. The SVGs are design references. Release assets still need generation.

| Surface | Display and constraints |
| --- | --- |
| Website, first run, window, About, accessible name, Finder, DMG | Eidolon Studio. Use Studio for narrow layouts and home screen short names. At smaller sizes keep the mark and each button’s action semantics. |
| Website and console | Use “Open Eidolon Studio”. Vibe Training can label a use case or subtitle. Coordinate `src/pages/vibe-training.astro`, `docs/figures/product-family.svg`, product cards and downloads in the sibling site. Preserve existing routes and service names. |
| Main conversation and research record | Keep New session, Playground, material selection, inspiration and Open Playground. Use 训练场 consistently in the [Chinese dictionary](../../../packages/infra/src/client/locales.ts). Preserve workspace and working directory distinctions. |
| Models, accounts and compute | Desktop users [configure providers and authorize Infra separately](connect/README.md). Keep actual provider names and chat imports. |
| About, open source and diagnostics | “Built on DeepSeek Harness”. Ship the [license](../../../../LICENSE) and third-party notices. Keep real package names, versions, technical errors, CLI names and environment variables. |

<a id="copy"></a>
## Copy by surface

| Surface and current example | 中文 | English |
| --- | --- | --- |
| Tagline · 组装无限可能，共探智能上限 | **用对话训练模型，用结果验证改进。** | **Train through conversation. Measure what improves.** |
| Empty home · 探索未至之境 | 你想让模型学会什么？ | What should your model learn? |
| Signed in · 开始深度求索吧 | 今天想验证什么？ | What would you like to test today? |
| Default composer · 描述你想要构建的内容 | 比如，帮我看看模型为什么总漏掉退款申请。 | For example, why does my model miss refund requests? |
| General activity · 深度求索中 | 正在处理 · `{duration}` | Working · `{duration}` |
| Desktop welcome | 连接 Eidolon Infra · 先在本机使用 · 配置自己的模型 | Connect Eidolon Infra · Continue locally · Configure your own model |

Introduce evaluation, data preparation and model improvement on first run. Preserve mode descriptions where they govern tools. Plan, queue and workspace selection prompts take precedence. Update screen reader text too. Show “Training” only for a confirmed server job state. Review [system prompts](../../../../packages/core/system-prompt/src/index.ts) and the [chat preset](../../../../packages/bundle/web-app/presets/chat.patch.yml) separately for assistant identity. Keep standard mode, model input and history intact.

<a id="surfaces"></a>
## Changes by entry point

| Entry | Current behavior and proposed change |
| --- | --- |
| Home and sidebar | Disable [official branding](../../../../packages/client/ui-brand-official/src/client/index.ts) and load a separate plugin. Cover both sidebar states, [fallback artwork](../../../../packages/client/ui-sidebar/src/client/SidebarRoot.tsx), [headline and preview badge](../../../../packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx) and [account greeting](../../../../packages/client/ui-settings-account/src/client/HeroGreeting.tsx). Retain [Infra home actions](../../../packages/infra/src/client/index.ts). |
| Web and home screen | Check titles in [Vite](../../../../apps/web/vite.config.ts) and [AppFrame](../../../../packages/client/ui-layout/src/client/AppFrame.tsx). Preserve the [HTML](../../../../apps/web/index.html) title placeholder. Replace the Apple name plus two SVGs, four PNGs and the manifest in [public](../../../../apps/web/public/). Check dark and light themes, maskable art, installed names and stale caches. |
| Conversation and settings | [Activity](../../../../packages/client/ui-chat/src/client/chat/RunningStatus.tsx) references the whale tail directly. Replace the motion and test reduced motion. Review [eight welcome and top-up WebPs](../../../../packages/client/ui-settings-account/src/client/assets/) and recapture images with old branding. Inspect [model announcements](../../../../packages/client/ui-settings-models/src/client/WelcomeNotice.tsx), plugin safety, pairing, Office previews, voice and permissions. |
| Hosted and development | Include the brand package, assets, versions and digests in the [hosted image](../README.md#image), [developer setup](../../../dev/prepare.mjs) and readiness checks. Verify an image from a clean checkout. |
| Native Mac UI | Cover the [welcome mark](../../../../apps/desktop/renderer/assets/welcome-brand.svg), [dictionary](../../../../apps/desktop/src/locale.ts), menus, About, errors, quit, restart, updates, microphone purpose and [Dock artwork](../../../../apps/desktop/resources/icon-macos.svg). The [welcome backend](../../../../apps/desktop/src/welcome-backend.ts) connects to the model provider. Check the entire flow through session recovery. |

<a id="cost"></a>
## DSH source impact

**Preview changes zero DSH source files in the checkout.** Web slots and the title already have entry points. The [first build report](implementation/README.md#checks) covers 46 upstream files in the isolated copy, including six Desktop and desktop-host files for startup, profiles, manual updates and remote configuration. The other [Mac integration points](architecture/README.md#budget) use a separate packager. Prioritize startup, profile composition and bundled dependencies for any upstream contributions.

The [inventory](inventory/README.md) finds 450 lines across 26 shared dictionary files, 271 across 13 other package dictionaries and 98 in one desktop dictionary. Languages, provider references and compatibility notices all count. Another 15 desktop files and 46 plugin metadata files matched. These are search candidates. Track persistent edits, build-time logic patches, copy keys and binary assets separately.

<a id="delivery"></a>
## Effort and delivery order

Estimates assume one engineer familiar with this repository. Start with a clean-account prototype for [updates, data and bundled dependencies](architecture/README.md#updates) before extending visual coverage. The stages include that prototype.

| Deliverable | Added days | Total | Gate |
| --- | ---: | ---: | --- |
| First Web pass | 2–3 | 2–3 | Mark, titles, home, sidebar, composer and home screen assets. |
| Web and hosted flows | 3–5 | 5–8 | English and Chinese, activity, onboarding, image, narrow layouts and both themes. |
| Local Mac prototype | 4–6 | 9–14 | Identity, directories, native UI, shipped plugins, coexistence and training with online dependencies. |
| Signing, notarization and manual installation | 3–5 | 12–19 | Keychain, DMG, tickets, manual replacement and upstream updates blocked. |
| Offline dependencies and recovery | 3–5 | 15–24 | Clean first run, offline and interrupted startup, plugin conflicts and regression tests. |
| Owned automatic updates | 3–5 | 18–29 | Existing storage and policy services, two-version update, withdrawal and channel isolation. |

Budget **15–24 person-days** for the first external candidate. The earlier 12–19 estimate assumed update infrastructure and excluded offline dependencies. Separate estimates make first-run and upgrade verification visible. New update services, single sign-on, legacy import, helper rebranding, additional language review and external site changes require separate estimates. This scope covers macOS arm64 only. Requirements for Intel, Linux and Windows builds remain unassessed.
