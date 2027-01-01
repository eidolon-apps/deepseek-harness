Describe the model you want. The AI looks at data, runs trials, trains and explains the result. Connect Eidolon Infra to run on cloud CPUs and GPUs.

## Start with a question

- **Solve a business problem.** “Our support model keeps promising refunds it cannot make. Find out where it goes wrong, then decide whether training is needed.”
- **Plan only.** “Suggest two ways to evaluate movie recommendations. Don’t run anything yet.”
- **Run a comparison.** “Compare the learning rates 1e-4 and 3e-4 and keep everything else the same.”

Every trial appears by itself in **Playground** on the right: what changed, what came out and whether to adopt it. You can check any finished result with your own examples.

## Account and compute

Check the SDK server address in **Settings** and sign in only to trusted sites. **Test connection** checks reachability. After choosing **Switch and sign in**, open the sign-in page in the account section and confirm the workspace. The new address takes effect after sign-in succeeds. Switching sites leaves your records in place and jobs running on the original site.

**Automatically use Eidolon Infra compute (Credit)** is off by default. When on, all conversations in this profile on this host can use compute under the current sign-in without asking each time. Deploying services and deleting resources still require separate approval. Signing in again, signing out or switching sites clears the permission.

Remote jobs may use workspace Credit. Cost information and spending limits are unavailable in the plugin. Submitted jobs can continue after you turn the switch off, sign out or disable the plugin. Check the original site to stop jobs and services you no longer need.

## How the five components work together

- **Eidolon Infra** manages your account, SDK and `eidolon` command. Research and training also requires this component.
- **Research and training** provides the tools for looking at data and running trials, and Playground. You can still use the `eidolon` command with this component off.
- **Playground records** keeps trials, results and conclusions on this computer. Turning it off suspends record access and research and training.
- **storage** manages local SQLite storage for Playground. **storage-domain** validates records and notifies the interface when they change. Keep both on to use Playground.

## Where your data goes

Sign-in credentials, Playground records and execution orders stay on the DSH host. Running experiments sends code and selected materials to the connected workspace. Cloud volumes retain models, results and larger input files after a job ends, so unchanged data is sent only once in a conversation. Conversations and tool output may reach the model provider for the current conversation.
