# Connect DSH Web to Eidolon Infra

English | [中文](README.zh.md)

**In the team’s Eidolon edition of DSH Web, sign in on the Plugins page.** Eidolon Infra is enabled by default at `https://api.eidolon.internal`. The DSH host must be able to reach and trust this internal site. No configuration file or training job is needed.

## Choose your starting point

| What you have | What to do |
| --- | --- |
| The **Eidolon Infra** plugin shows **Not connected** or **Connected** | Go to [sign-in and verification](#login) |
| The plugin shows **No address set** | Ask the DSH host operator to [configure the site](#site) and restart with the same Web profile |
| A source checkout containing `eidolon/` | Use the [source launcher](#source) to install the plugin |
| DSH Web is installed but the plugin is missing | Request a compatible [plugin archive](#package) or a checkout containing `eidolon/` |

<a id="login"></a>
## Sign in and verify

1. In DSH, open **Plugins → Eidolon Infra**. Enable the plugin if necessary. Wait for the connection program to install, then select **Sign in**. If it already says **Connected**, check the workspace directly.
2. In the browser, sign in to your Infra account, select your workspace and approve the connection. If prompted for a code, enter the one on the plugin page. Only approve a sign-in you initiated.
3. Return to the plugin page. Check for **Connected** and the correct workspace name. This verifies sign-in and site access. Running a job also requires workspace permissions, quota and available resources.

To use chat, check your conversation model under **Settings → Models**. Model credentials and Infra sign-in are separate. Keep keys and login tokens out of chat. No separate Modal account is required.

<a id="site"></a>
## Change the site (optional)

The person running DSH Web performs these steps. If your team hosts the web app, contact its operator. DSH stores the Infra sign-in on the host. People sharing a system account and plugin directory share that sign-in. Confirm each person has an isolated account environment before signing in.

Only configure an override to switch sites. The source launcher reads `$DSH_HOME/infra.yml` if present, by default `~/.dsh/eidolon-dev/infra.yml`. For a separate plugin installation, run `dsh web --patch /path/to/infra.yml`. Merge changes into existing settings.

Ask the administrator for the **Infra HTTPS API address** and replace the example domain below. Keep the console URL, model endpoint and DSH web address out of `serverUrl`.

```yaml
- id: eidolon-infra
  config:
    serverUrl: https://api.example.com
```

<a id="source"></a>
## Launch from source

Run these commands in a macOS or Linux terminal from the root of the team checkout containing `eidolon/dev/web.sh`. Prepare Node.js (`^24.22.3 || >=26.13.1`), pnpm 11.28.5, uv and Python 3.11 through 3.15. Initial installation requires access to package registries.

```sh
pnpm install
pnpm run build
pnpm -C eidolon install
```

On first launch, run the command below to build, install and enable the plugin and open DSH Web. You can then bookmark `http://127.0.0.1:3104/`.

```sh
pnpm -C eidolon dev:web
```

Next, [sign in and verify](#login). After stopping the server, use `pnpm -C eidolon start:web` to launch the installed version again. Only one instance can listen on port 3104 at a time.

<a id="package"></a>
## Install a team plugin archive into DSH Web

Use this path if you have the `dsh` command and manage the Web profile. Plugin `@eidolon-apps/dsh-infra` 0.1.0 declares support for DSH `>=0.4.0-alpha.1 <0.5.0`. Check the version and ensure the host has Python 3.11 through 3.15, pip and access to the Python package index. Skip this section if you used the source launcher.

Replace the path with the absolute path to the trusted plugin archive. Run both lines the first time. On subsequent launches, run only the second line with the same `DSH_HOME`. Keep the archive at its original location.

```sh
dsh plugin --profile web add /path/to/eidolon-apps-dsh-infra-0.1.0.tgz
dsh web
```

[Sign in and verify](#login) in DSH. This launch uses the address and port of your Web profile.

## Troubleshoot the connection

| Symptom | What to check |
| --- | --- |
| **No address set** | Check that you have the updated team plugin and that no override clears `serverUrl` |
| Connection program installation fails | Check Python, venv, pip and access to the Python package index. Set `python` under `config` to the interpreter’s absolute path if needed, then restart |
| **Cannot connect right now** | Check the API, network and certificate. Select **Retry** before changing your sign-in |
| Expired sign-in or wrong workspace | Sign in again on the plugin page and choose the intended workspace. Signing out revokes the token and leaves submitted background jobs running |

**For team distribution**, each person should authorize their own account. Never share another user’s `DSH_HOME`, `credentials-*.toml`, private keys or sign-in links.
