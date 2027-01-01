# Studio desktop welcome and Infra Connect

English | [中文](README.zh.md)

[Local packaging](../implementation/README.md) · [Infra requirements](../../infra/desktop/README.md)

## Summary

**Preview 0.2.0 uses Infra registration and sign-in.** The desktop keeps the first-run welcome screen. Studio collects no phone numbers, passwords or verification codes. Local projects and personal model credentials require no registration.

## Table of contents

- [Upgrade from an earlier preview](#upgrade)
- [Access and charges](#access)
- [Site configuration](#site)
- [Isolated verification](#checks)

-----

<a id="upgrade"></a>
## Upgrade from an earlier preview

The [welcome screen](../../../../distribution/connect/WelcomePage.tsx.in) offers Connect Eidolon Infra, Continue locally and Configure your own model. These open Connections, the workspace and Models respectively. A previous choice or configured model skips the welcome screen. Credential recovery still surfaces the reset notice.

**Upgrading from 0.1.0.** Projects, keys and sessions remain in the same Preview profile. Users who previously used only a DeepSeek account must choose `deepseek` or another provider under Settings → Models → Add model provider and configure credentials. Studio never converts a prior session to an API key or binds it to Infra. The legacy API-key route supports existing keys. Check the model and payer when selecting a new route.

The [build overlay](../../../../distribution/workbench.mjs) removes the desktop provider account menu, notifications, credential prompt, pinned ordering and account inference route. The desktop composition disables both bundled DeepSeek search paths and their settings. HTTP fetch remains available. This version supplies no replacement search service.

<a id="access"></a>
## Access and charges

| Entry | Access and usage |
| --- | --- |
| Settings → Models | Providers bill their own keys. For shared models confirm the workspace and approve `model_invoke` in the browser. Authorized models that support tools enter the picker. |
| Settings → Connections | Grant shared models or training separately. Training requests `contributor` in one dedicated environment, including deployment, code execution and volume writes. The grant establishes delegation only. Job dispatch through this grant is pending. |
| Plugins → Eidolon Infra | The existing CLI path issues a separate workspace SDK credential on explicit request. Connection failures never trigger this login. Connect leaves automatic compute unchanged. |

Connect starts only when you choose a resource. The browser opens the configured Studio service and Infra consent page. Studio receives the authorized account, workspace, environments and grant identifiers. When you select a shared model and send a request, Studio sends the model input, including any attached context and tool results, to the configured model gateway. Disconnect shared models to remove the route. This does not recall earlier requests.

Connections last for the running Host. Disconnect both grants before switching accounts. Quitting does not revoke Infra authorization. Disconnecting does not cancel running jobs. If revocation cannot be confirmed, review or revoke access in Connected apps in the Infra console.

<a id="site"></a>
## Site configuration

The app ships without a public service. An operator configures two trusted HTTPS origins in `~/.eidolon-studio-preview/eidolon-infra/studio-connect.json` and selects Check again. Include only scheme, host and optional port. The example uses reserved domains. `service` identifies the [Studio service](../../../../studio/connect/broker.mjs). `models` identifies the Infra model gateway. Both are independent of the SDK and update origins.

```json
{
  "schema": 1,
  "service": "https://studio.example.org",
  "models": "https://models.example.org"
}
```

The [desktop Host](../../../../brand/connect.js) keeps sessions in memory and validates the resource, user and model destination. The renderer receives display state and a single-use browser URL. Personal keys work without the service. Use the service prototype only in isolated tests. See the [release requirements](../../infra/desktop/README.md).

<a id="checks"></a>
## Isolated verification

Run `node --test eidolon/distribution/connect.test.mjs` from the repository root. The tests use temporary RSA keys on loopback for callback binding, PKCE, denial, revocation, mismatched users, empty catalogs and wrong scopes. After packaging follow the [local checks](../implementation/README.md#checks). The probe simulates browser approval. The real client uses a fixture model and receives local streamed output. No production site, GPU request or billable job is involved.
