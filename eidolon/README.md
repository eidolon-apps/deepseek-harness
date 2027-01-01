# Eidolon on DSH

English | [中文](README.zh.md)

Describe the model you want. The AI looks at data, runs trials, trains and explains the result. You can also ask only for data or an evaluation report. DeepSeek Harness (DSH) supplies the conversation, tools, approvals and workspaces, and work runs on the connected Eidolon Infra account. The [product description](docs/README.md) explains the goals and choices.

Start in **Standard** and describe the task in chat. Each main Session has its own [Playground](docs/playground/README.md#entry) in the right sidebar, which lists every trial and its conclusion. This folder contains the plugins and evaluations for the fork.

To get started, [sign in to Eidolon Infra and check your workspace](docs/infra/connect/README.md).

## Contents

| Path | What it is |
| --- | --- |
| [Studio for Apple silicon](docs/studio/distribution/implementation/README.md) | Build and verify a locally signed Preview with `pnpm -C eidolon run package:studio:mac`. Includes Infra and the Python CLI |
| [`packages/infra`](packages/infra/README.md) | DSH plugins that connect an Eidolon Infra account, give the agent the `eidolon` command, and train models by conversation |
| [Progress tests](evals/progress/README.md) | A real model completes a task on a real site and is scored by questions the agent cannot see. The offline part runs with `pnpm -C eidolon run test:progress` |
| [Offline cases](evals/vibe/README.md) | Training requests in users' own words. Checks that the agent does not misread them. `pnpm -C eidolon run test:vibe` needs no model or site |
| [Offline replay](evals/replay/README.md) | Replays the installed plugin with a scripted model and site, and checks what the model sees. No account needed |

## Develop

This folder is a pnpm workspace of its own. It installs the published DSH packages that match the version of this fork, so it builds without building DSH. You need Node.js, pnpm, and [uv](https://docs.astral.sh/uv/).

```bash
cd eidolon
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

The tests of the `eidolon` command itself run in a Python environment that has its locked requirements and pytest:

```bash
cd eidolon/packages/infra/python
uv venv .venv
uv pip install --python .venv/bin/python --require-hashes -r requirements.lock
uv pip install --python .venv/bin/python pytest
.venv/bin/python -m pytest tests
```

<a id="try-a-plugin-in-dsh"></a>
## Try the plugin in DSH

Run `pnpm install` and `pnpm run build` in the repository root to prepare DSH Web. Install the Eidolon workspace dependencies as described above. Run the commands below from the repository root.

### Keep one local Web server

The [development launcher](dev/web.sh) uses `~/.dsh/eidolon-dev` by default. If you set `DSH_HOME`, use the same absolute directory in every terminal. Keep it across restarts to reuse the Web profile, Sessions, Playgrounds and login signing key.

First launch creates the directory and installs and enables the plugin. Sign in under **Plugins → Eidolon Infra** to use `https://api.eidolon.internal`. To change sites, override `serverUrl` in `$DSH_HOME/infra.yml` as described in the [plugin settings](packages/infra/README.md).

| When | Command | Result |
| --- | --- | --- |
| First launch or update with the server stopped | `pnpm -C eidolon dev:web` | Builds and packs the plugin, installs it through DSH and starts the Web profile |
| Start with the installed version | `pnpm -C eidolon start:web` | Skips the build and installation |
| Update the running server from a second terminal | `pnpm -C eidolon reload:web` | Rebuilds and installs the plugin, then publishes a new copy of the Web patch to request [DSH hot reload](../packages/boot/hmr/README.md) |

Both launch commands check port 3104 before changing the profile and stop if it is in use. Keep the server running while you work. After an update, check the server terminal for the reload result. If DSH requests a restart, stop that instance and use `start:web` with the same home.

The launcher manages `eidolon-web.generated.yml` in `DSH_HOME`. DSH compares patch contents, so every successful install changes a comment in that copy and leaves `infra.yml` untouched. To switch a server launched with the older static patch, wait for active operations to finish, stop the server and run `pnpm -C eidolon dev:web` once. Subsequent updates use `reload:web`. If the browser tab is already open and signed in, append `--no-open` to `dev:web` or `start:web` to reuse it.

On a local desktop, DSH opens the default browser, sets a login cookie and redirects to `http://127.0.0.1:3104/`. Bookmark this clean address. The launcher suppresses printing the login link, which contains a credential.

- **403 Forbidden** can occur after following a link from another site. DSH checks the request source before sign-in and rejects requests marked `Sec-Fetch-Site: cross-site`. Use the bookmark or paste the clean address directly into the address bar.
- **401** at the clean address shows the sign-in page when this browser has no valid cookie. Use the browser DSH opened. To sign in with another browser, request pairing and approve the matching code under **Settings → Remote connection** in the signed-in browser.

### Test a separate installation

To test the packed file manually, use a separate `DSH_HOME` in another terminal. This example uses the default DSH Web settings.

```bash
(cd eidolon && pnpm build && cd packages/infra && pnpm pack --pack-destination /tmp/eidolon)
export DSH_HOME=/tmp/eidolon/home
pnpm dsh plugin --profile web add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
pnpm dsh web
```

Adding the plugin by its folder also works and picks up a new build after a restart. Do not switch the same profile from the folder to the packed file: pnpm then deletes `node_modules` in the plugin's folder. `pnpm install` in `eidolon` restores it.

## Check a change

| What to confirm | How |
| --- | --- |
| Code and interface | Run `pnpm typecheck` and `pnpm test` in `eidolon` |
| What the model sees | Build DSH, add the packed plugin to the `sdk` profile of a separate DSH home, set `EIDOLON_LIVE_SDK` to that folder and run `pnpm -C eidolon run test:replay`. The [replay README](evals/replay/README.md) has the full commands and how to record again |
| Whether the agent gets the work done | Run the [progress tests](evals/progress/README.md) on a real site. They use model credit and compute |
| Whether a user finds it easy | Work in the browser in your own words, from the request to the delivered result. The [roadmap](docs/roadmap/README.md#acceptance) gives the criteria |

## Merge a new DSH version

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

Then set the `@deepseek-ai/*` versions in `eidolon/packages/*/package.json` and the `engines.dsh` range to that release, run `pnpm install` in `eidolon`, and run the checks above.

This repository is public. Keep site addresses, credentials, and product plans out of it.
