Use standard conversations to design experiments, inspect data and compare results. Connect an Eidolon Infra workspace when you need cloud CPUs or GPUs.

## Start with a question

- **Plan only.** “Suggest two ways to evaluate movie recommendations. Don’t run anything yet.”
- **Inspect local data.** “Count missing and duplicate values in my ratings table. Which could affect the comparison?”
- **Run a comparison.** “Use one CPU core to run a baseline, then compare four parameter sets. List each result.”

Local checks and saved records require no remote compute. Running a remote program to look up history still counts toward usage. Standalone commands do not automatically attach their runs to Playground entries.

## Account and compute

Check the SDK server address in **Settings** and sign in only to trusted sites. **Test connection** checks reachability. After choosing **Switch and sign in**, open the sign-in page in the account section and confirm the workspace. The new address takes effect after sign-in succeeds. Switching sites leaves your records in place and jobs running on the original site.

**Automatically use Eidolon Infra compute (Credit)** is off by default. When on, all conversations in this profile on this host can use compute under the current sign-in without asking each time. Deploying services and deleting resources still require separate approval. Signing in again, signing out or switching sites clears the permission.

Remote jobs may use workspace Credit. Cost information and spending limits are unavailable in the plugin. Submitted jobs can continue after you turn the switch off, sign out or disable the plugin. Check the original site to stop jobs and services you no longer need.

## How the five components work together

- **Eidolon Infra** manages your account, SDK and `eidolon` command. Research and training also requires this component.
- **Research and training** provides conversation tools, Playground, evaluation and model delivery. You can still use the `eidolon` command with this component off.
- **Playground records** keeps plans, versions, layouts and run history locally. Turning it off suspends record access and the tools that rely on it.
- **storage** manages local SQLite storage for Playground. **storage-domain** validates records and notifies the interface when they change. Keep both on to use Playground.

## Where your data goes

Sign-in credentials, Playground records and execution orders stay on the DSH host. Running experiments sends code and selected materials to the connected workspace. Cloud volumes can retain models and results after a job ends. Conversations and tool output may reach the model provider for the current conversation.
