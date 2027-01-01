# Studio brand inventory

English | [中文](README.zh.md)

[Brand and distribution](../README.md) · [Overlay design](../architecture/README.md#overlay) · [Mac release](../macos/README.md)

## Summary

This inventory covers the DSH 0.4.0-alpha.1 working tree on 2027-01-01. Count each physical line once. **101 files and 902 lines are candidates.** Languages count separately. For included packages, distinguish Studio branding, real providers and technical identifiers. Binary images, inline graphics, composed strings and copy outside the search terms require [UI inspection](../README.md#surfaces).

## Table of contents

- [Search method](#method)
- [Shared client](#client)
- [Other features](#extra)
- [Desktop dictionary](#desktop)
- [Desktop and distribution code](#code)
- [Plugin metadata](#plugins)

-----

<a id="method"></a>
## Search method

[Client](#client) and [other package](#extra) searches cover `packages/*/*/src/**/*.ts` paths matching `locales?\b`. Count the [desktop dictionary](#desktop) separately. [Plugin metadata](#plugins) covers `packages/*/*/locale/*.json`. Apply the first expression below. Apply the second to [desktop code](#code) in ts, mjs, html and js under `apps/{desktop,desktop-publisher,desktop-host}/{src,scripts,renderer}`. Skip separate files for other platforms, tests and the desktop dictionary. Ignore comment lines beginning with `//`, `/*` or `*` in both searches.

```text
DeepSeek Harness|\bDSH\b|深度求索|探索未至之境|Into the Unknown|Deep diving|Time for a deep dive|组装无限可能|Build potential
DeepSeek Harness|deepseek-harness|com\.deepseek\.harness|download\.deepseek\.com|dsh:\/\/open
```

<a id="client"></a>
## Shared client

26 files, 450 lines.

| File | Lines | Lines at review |
| --- | ---: | --- |
| [locale/src/locales/de.ts](../../../../../packages/client/locale/src/locales/de.ts) | 1 | 37 |
| [locale/src/locales/en.ts](../../../../../packages/client/locale/src/locales/en.ts) | 1 | 36 |
| [locale/src/locales/es.ts](../../../../../packages/client/locale/src/locales/es.ts) | 1 | 37 |
| [locale/src/locales/fr.ts](../../../../../packages/client/locale/src/locales/fr.ts) | 1 | 37 |
| [locale/src/locales/ja.ts](../../../../../packages/client/locale/src/locales/ja.ts) | 1 | 37 |
| [locale/src/locales/pt.ts](../../../../../packages/client/locale/src/locales/pt.ts) | 1 | 37 |
| [locale/src/locales/ru.ts](../../../../../packages/client/locale/src/locales/ru.ts) | 1 | 37 |
| [locale/src/locales/zh.ts](../../../../../packages/client/locale/src/locales/zh.ts) | 1 | 34 |
| [remote-connection/src/client/locales.ts](../../../../../packages/client/remote-connection/src/client/locales.ts) | 8 | 10, 49, 88, 123, 158, 193, 228, 263 |
| [ui-action-cards/src/client/locales.ts](../../../../../packages/client/ui-action-cards/src/client/locales.ts) | 8 | 8, 24, 37, 50, 63, 76, 89, 102 |
| [ui-agent-preset/src/client/guide-locales.ts](../../../../../packages/client/ui-agent-preset/src/client/guide-locales.ts) | 26 | 14, 73, 75, 81, 108, 167, 169, 175, 220–221, 295, 297, 303, 385, 387, 393, 475, 477, 483, 507, 566, 568, 574, 656, 658, 664 |
| [ui-agent-preset/src/client/locales.ts](../../../../../packages/client/ui-agent-preset/src/client/locales.ts) | 24 | 47, 75, 89, 100, 123, 137, 155, 176, 185, 195, 223, 237, 248, 276, 290, 301, 329, 343, 354, 382, 396, 407, 435, 449 |
| [ui-chat/src/client/locale.ts](../../../../../packages/client/ui-chat/src/client/locale.ts) | 12 | 101–102, 201, 330–331, 430, 656, 882, 1108, 1334, 1560, 1786 |
| [ui-conversation/src/client/locales.ts](../../../../../packages/client/ui-conversation/src/client/locales.ts) | 10 | 80, 405, 498, 823, 1240, 1650, 2067, 2484, 2901, 3318 |
| [ui-creation-recommendations/src/client/locales.ts](../../../../../packages/client/ui-creation-recommendations/src/client/locales.ts) | 8 | 26, 67, 105, 160, 216, 272, 328, 384 |
| [ui-entry-customization/src/client/locales.ts](../../../../../packages/client/ui-entry-customization/src/client/locales.ts) | 24 | 7–9, 18–20, 29–31, 40–42, 51–53, 62–64, 73–75, 84–86 |
| [ui-model-selection/src/client/locales.ts](../../../../../packages/client/ui-model-selection/src/client/locales.ts) | 8 | 29, 60, 88, 116, 144, 172, 200, 228 |
| [ui-plugin-manager/src/client/locales.ts](../../../../../packages/client/ui-plugin-manager/src/client/locales.ts) | 152 | 10, 31, 33–34, 36, 94–95, 114–115, 129–130, 140–141, 187, 264, 296–297, 307–308, 346, 367, 369–370, 372, 430–431, 450–451, 465–466, 476–477, 523, 600, 632–633, 643–644, 679, 709, 711–712, 714, 749, 774–775, 794, 807–808, 818–819, 865, 942, 974–977, 1012, 1042, 1044–1045, 1047, 1105–1106, 1125–1126, 1140–1141, 1151–1152, 1198, 1275, 1307–1310, 1345, 1375, 1377–1378, 1380, 1438–1439, 1458–1459, 1473–1474, 1484–1485, 1531, 1608, 1640–1643, 1678, 1708, 1710–1711, 1713, 1771–1772, 1791–1792, 1806–1807, 1817–1818, 1864, 1941, 1973–1976, 2011, 2041, 2043–2044, 2046, 2104–2105, 2124–2125, 2139–2140, 2150–2151, 2197, 2274, 2306–2309, 2344, 2374, 2376–2377, 2379, 2437–2438, 2457–2458, 2472–2473, 2483–2484, 2530, 2607, 2639–2642 |
| [ui-plugin-market/src/client/locales.ts](../../../../../packages/client/ui-plugin-market/src/client/locales.ts) | 32 | 64–67, 166–169, 265–268, 364–367, 463–466, 562–565, 661–664, 760–763 |
| [ui-plugin-recommendations/src/client/locales.ts](../../../../../packages/client/ui-plugin-recommendations/src/client/locales.ts) | 16 | 6, 15, 43, 52, 77, 86, 111, 120, 145, 154, 179, 188, 213, 222, 247, 256 |
| [ui-schedule/src/client/recommendation-locales.ts](../../../../../packages/client/ui-schedule/src/client/recommendation-locales.ts) | 16 | 19, 21, 56, 58, 93, 95, 130, 132, 167, 169, 204, 206, 241, 243, 278, 280 |
| [ui-settings-account/src/client/locales.ts](../../../../../packages/client/ui-settings-account/src/client/locales.ts) | 34 | 16, 27–28, 34, 38, 57, 68–69, 75, 79, 107, 127–128, 140, 162, 173–174, 180, 202, 213–214, 220, 242, 253–254, 260, 282, 293–294, 300, 322, 333–334, 340 |
| [ui-settings-account/src/client/locales/onboarding.ts](../../../../../packages/client/ui-settings-account/src/client/locales/onboarding.ts) | 40 | 5–6, 9, 22, 36, 48–49, 52, 65, 79, 91–92, 95, 108, 122, 134–135, 138, 151, 165, 177–178, 181, 194, 208, 220–221, 224, 237, 251, 263–264, 267, 280, 294, 306–307, 310, 323, 337 |
| [ui-settings-models/src/client/locales.ts](../../../../../packages/client/ui-settings-models/src/client/locales.ts) | 8 | 189, 389, 586, 783, 980, 1177, 1374, 1571 |
| [ui-sidebar-browser/src/client/locales.ts](../../../../../packages/client/ui-sidebar-browser/src/client/locales.ts) | 8 | 25, 58, 95, 125, 155, 185, 215, 245 |
| [ui-sidebar-documentpreview/src/client/office/locales.ts](../../../../../packages/client/ui-sidebar-documentpreview/src/client/office/locales.ts) | 8 | 11, 33, 52, 71, 90, 109, 128, 147 |

<a id="extra"></a>
## Other features

13 files, 271 lines.

| File | Lines | Lines at review |
| --- | ---: | --- |
| [account/deepseek-chat-import/src/client/locales.ts](../../../../../packages/account/deepseek-chat-import/src/client/locales.ts) | 8 | 9, 72, 132, 192, 252, 312, 372, 432 |
| [computer-use/app-cast/src/client/locales.ts](../../../../../packages/computer-use/app-cast/src/client/locales.ts) | 8 | 12, 26, 38, 50, 62, 74, 86, 98 |
| [computer-use/cua-animations/src/locales.ts](../../../../../packages/computer-use/cua-animations/src/locales.ts) | 16 | 29, 31, 35, 37, 41, 43, 47, 49, 53, 55, 59, 61, 65, 67, 71, 73 |
| [computer-use/cua/src/client/locales.ts](../../../../../packages/computer-use/cua/src/client/locales.ts) | 47 | 16, 24, 29, 40, 57, 63, 91, 101, 106, 114, 131, 137, 165, 176, 188, 219, 225, 253, 258, 264, 276, 293, 299, 327, 332, 338, 350, 367, 373, 401, 406, 412, 424, 441, 447, 475, 480, 486, 498, 515, 521, 549, 554, 560, 572, 589, 595 |
| [computer-use/cua/src/system-input-locales.ts](../../../../../packages/computer-use/cua/src/system-input-locales.ts) | 8 | 14–21 |
| [connector/feishu/src/locales.ts](../../../../../packages/connector/feishu/src/locales.ts) | 8 | 26, 76, 123, 170, 217, 264, 311, 358 |
| [connector/linear/src/locales.ts](../../../../../packages/connector/linear/src/locales.ts) | 8 | 135–142 |
| [connector/notion/src/locales.ts](../../../../../packages/connector/notion/src/locales.ts) | 8 | 135–142 |
| [connector/tencent-docs/src/locales.ts](../../../../../packages/connector/tencent-docs/src/locales.ts) | 8 | 135–142 |
| [experimental/client-ui-connectors/src/client/locales.ts](../../../../../packages/experimental/client-ui-connectors/src/client/locales.ts) | 40 | 94, 97, 118, 124, 132, 238, 241, 262, 268, 276, 379, 382, 403, 409, 417, 520, 523, 544, 550, 558, 661, 664, 685, 691, 699, 802, 805, 826, 832, 840, 943, 946, 967, 973, 981, 1084, 1087, 1108, 1114, 1122 |
| [experimental/client-ui-voice-input/src/client/locales.ts](../../../../../packages/experimental/client-ui-voice-input/src/client/locales.ts) | 72 | 17, 55–58, 61–62, 97, 120, 149, 187–190, 193–194, 229, 252, 285, 323–326, 329–330, 376, 400, 426, 464–467, 470–471, 506, 529, 555, 593–596, 599–600, 635, 658, 684, 722–725, 728–729, 764, 787, 813, 851–854, 857–858, 893, 916, 942, 980–983, 986–987, 1022, 1045 |
| [experimental/liveshare/src/client/locales.ts](../../../../../packages/experimental/liveshare/src/client/locales.ts) | 32 | 78, 100, 124, 201, 316, 338, 362, 439, 554, 576, 600, 677, 792, 814, 838, 915, 1030, 1052, 1076, 1153, 1268, 1290, 1314, 1391, 1506, 1528, 1552, 1629, 1744, 1766, 1790, 1867 |
| [mcp/mcp-account/src/locales.ts](../../../../../packages/mcp/mcp-account/src/locales.ts) | 8 | 17, 48, 76, 104, 132, 160, 188, 216 |

<a id="desktop"></a>
## Desktop dictionary

1 file, 98 lines.

| File | Lines | Lines at review |
| --- | ---: | --- |
| [desktop/src/locale.ts](../../../../../apps/desktop/src/locale.ts) | 98 | 44, 46, 48, 53–54, 57, 72, 74, 104–105, 107, 109, 186, 270, 272, 274, 279–280, 283, 298, 300, 330–331, 333, 335, 412, 494, 496, 498, 503–504, 507, 522, 524, 554–555, 557, 636, 718, 720, 722, 727–728, 731, 746, 748, 778–779, 781, 860, 942, 944, 946, 951–952, 955, 970, 972, 1002–1003, 1005, 1084, 1166, 1168, 1170, 1175–1176, 1179, 1194, 1196, 1226–1227, 1229, 1308, 1390, 1392, 1394, 1399–1400, 1403, 1418, 1420, 1450–1451, 1453, 1532, 1614, 1616, 1618, 1623–1624, 1627, 1642, 1644, 1674–1675, 1677, 1756 |

<a id="code"></a>
## Desktop and distribution code

15 files, 29 lines.

| File | Lines | Lines at review |
| --- | ---: | --- |
| [desktop-publisher/src/desktop-auto-update-environment.mjs](../../../../../apps/desktop-publisher/src/desktop-auto-update-environment.mjs) | 1 | 29 |
| [desktop-publisher/src/desktop-publish-config.ts](../../../../../apps/desktop-publisher/src/desktop-publish-config.ts) | 1 | 31 |
| [desktop-publisher/src/desktop-publish-targets.ts](../../../../../apps/desktop-publisher/src/desktop-publish-targets.ts) | 3 | 23, 25, 34 |
| [desktop/scripts/desktop-build-paths.mjs](../../../../../apps/desktop/scripts/desktop-build-paths.mjs) | 3 | 112, 114–115 |
| [desktop/scripts/desktop-build-version-discovery.ts](../../../../../apps/desktop/scripts/desktop-build-version-discovery.ts) | 2 | 35, 110 |
| [desktop/scripts/desktop-package-environment.mjs](../../../../../apps/desktop/scripts/desktop-package-environment.mjs) | 1 | 32 |
| [desktop/scripts/desktop-upload-plan.ts](../../../../../apps/desktop/scripts/desktop-upload-plan.ts) | 1 | 232 |
| [desktop/scripts/development-app.ts](../../../../../apps/desktop/scripts/development-app.ts) | 2 | 39, 43 |
| [desktop/scripts/electron-builder-config.mjs](../../../../../apps/desktop/scripts/electron-builder-config.mjs) | 5 | 118, 126, 130, 182, 269 |
| [desktop/scripts/macos-notarization-proxy.ts](../../../../../apps/desktop/scripts/macos-notarization-proxy.ts) | 1 | 27 |
| [desktop/scripts/package-macos.ts](../../../../../apps/desktop/scripts/package-macos.ts) | 2 | 81, 113 |
| [desktop/scripts/package-target.ts](../../../../../apps/desktop/scripts/package-target.ts) | 3 | 419, 586, 592 |
| [desktop/scripts/retain-desktop-ci.ts](../../../../../apps/desktop/scripts/retain-desktop-ci.ts) | 1 | 75 |
| [desktop/scripts/verify-retained-desktop.ts](../../../../../apps/desktop/scripts/verify-retained-desktop.ts) | 1 | 48 |
| [desktop/src/main.ts](../../../../../apps/desktop/src/main.ts) | 2 | 1288, 1733 |

<a id="plugins"></a>
## Plugin metadata

46 files, 54 lines.

| Directory | Lines | Languages |
| --- | ---: | --- |
| [experimental/badge-skill-bundle](../../../../../packages/experimental/badge-skill-bundle/locale/) | 8 | de, en, es, fr, ja, pt, ru, zh |
| [experimental/inspector-profile](../../../../../packages/experimental/inspector-profile/locale/) | 8 | de, en, es, fr, ja, pt, ru, zh |
| [experimental/skill-badge](../../../../../packages/experimental/skill-badge/locale/) | 16 | de, en, es, fr, ja, pt, ru, zh |
| [llm/llm-pi-ai](../../../../../packages/llm/llm-pi-ai/locale/) | 7 | de, es, fr, ja, pt, ru, zh |
| [shell/shell-env](../../../../../packages/shell/shell-env/locale/) | 7 | de, es, fr, ja, pt, ru, zh |
| [subagent/subagent-dsh-sdk](../../../../../packages/subagent/subagent-dsh-sdk/locale/) | 8 | de, en, es, fr, ja, pt, ru, zh |
