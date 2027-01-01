# Studio welcome, models and compute

English | [中文](README.zh.md)

[Local packaging](../implementation/README.md) · [Integration inventory](../compatibility/README.md) · [Infra coordination](../../infra/desktop/README.md)

## Summary

**Preview 0.3.0 can start locally.** Users configure their own chat providers. Sign in through the Infra plugin for remote compute. No Studio account is required. Signing in to Infra neither adds a model nor enables automatic compute.

## Table of contents

- [Upgrading a preview](#upgrade)
- [Actions and authorization](#access)
- [Site configuration](#site)
- [Isolated checks](#checks)

-----

<a id="upgrade"></a>
## Upgrading a preview

The [brand plugin](../../../../brand/client.js) contributes a first-run dialog to `settings.onboarding`. Studio remembers the choice and can skip the dialog for existing credentials. A credential reset takes precedence. Projects, sessions and provider settings stay in the Preview profile.

If you relied on the DeepSeek account or dedicated route, open Settings → Models → Add provider, select `deepseek` or another provider and check the credential source and billing account. Studio does not convert logins to keys. The experimental shared model and `studio-connect.json` no longer take effect. Review any past grants on the experimental site and revoke them there if necessary.

**Playground history.** The bundled Infra version determines which records Playground can read. Before upgrading, review the [plugin migration guide](../../../../../docs/upgrade-guide/v0.4.0-alpha.1/eidolon-playground/guide.md), check active jobs and retrieve any reports, data and models you need in the original version.

<a id="access"></a>
## Actions and authorization

| Welcome action | Result |
| --- | --- |
| Continue locally | Open the workspace and Playground. Configure a model before sending a chat request. |
| Configure your own model | Open the native provider settings. DeepSeek, Anthropic and OpenAI share one form. The selected service receives and bills requests. |
| Connect Eidolon Infra | Open the plugin account page. Both sign-in and automatic compute require user action. Closing the page leaves existing jobs running. |

The [product profile](../../../../brand/cordis.patch.yml) disables dedicated DeepSeek account, notification, inference and search plugins. Standard providers and HTTP fetching remain available. There is no separate connection panel, provider list or credential resolver.

**Session data.** General settings omit DeepSeek chat import and the session log upload switch. The standard Studio profile disables the import routes, the DeepSeek request extension that adds session logs and subagent headers, and the feedback log exporter. A saved upload preference does not activate these plugins. Existing local sessions remain available. If you choose DeepSeek as your provider, it receives the messages and context needed for inference. Review any additional plugins or profile changes separately.

<a id="site"></a>
## Site configuration

Check the SDK site in Plugins → Eidolon Infra before following the [plugin instructions](../../../../packages/infra/README.md). The plugin manages workspace grants, automatic use, sign-out and site changes. The SDK site is independent of the plugin update URL.

<a id="checks"></a>
## Isolated checks

Use the [local checks](../implementation/README.md#checks) for all three actions. Separately run `pnpm -C eidolon run test:studio-connect` on loopback to test browser grants, PKCE, denial, revocation and account separation. The desktop excludes the [experimental session](../../../../studio/connect/session.mjs) and [prototype service](../../../../studio/connect/broker.mjs).
