# Devcrew for OpenCode

Connect OpenCode Desktop to your [Devcrew](https://clouddevcrew.com) account.

See your assigned tasks in a side panel, choose one to work on, load its context into OpenCode, and post comments without switching to the web app.

## Requirements

- OpenCode Desktop with the experimental GUI plugin API
- A Devcrew account
- Node.js 20+ for local development

## Install

```bash
opencode plugin add github:matechcode/clouddevcrew_plugin_opencode
```

Then open OpenCode Desktop, open the **Devcrew** panel, and sign in.

If the command is not available, add the package to your global `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:matechcode/clouddevcrew_plugin_opencode"]
}
```

OpenCode Desktop asks for approval before enabling a GUI plugin.

## Sign in

1. Click **Sign in to Devcrew** in the Devcrew panel.
2. The panel shows a device code and the link `https://clouddevcrew.com/device`.
3. Open that link in your browser. If you are not signed in to Devcrew, sign in first.
4. Enter the code from the panel and click **Approve device**.
5. Return to OpenCode and click **I approved it**.

Use **Back** in the panel to return to the first step and start over. If the link or code is missing, click **Back** and try **Sign in to Devcrew** again.

The plugin stores the resulting device token in OpenCode plugin storage. It is not written to `opencode.json` and never contains your Devcrew password.

## What it does

- Shows your assigned tasks for the workspace you pick at the top of the panel
- Groups tasks by priority and shows status, project, feature, due date, subtask and comment counts
- Opens any task in a drawer that overlays the list, with brief, discussion and task context
- Refreshes automatically every 45 seconds and on demand
- Starts a task by assigning it to you when it has no assignee
- Loads the task brief, parent brief, recent discussion and structured API request/response payloads
- Shows and copies the branch name the task should use: `agent/<shortTaskId>`
- Posts comments back to the task, including comments from sibling subtasks
- Signs out and clears the stored token

The short task ID shown in Devcrew is the first 8 characters of the task UUID. The branch name uses the same value, for example:

```text
task:   #3f3936a2
branch: agent/3f3936a2
```

## Development

```bash
git clone https://github.com/matechcode/clouddevcrew_plugin_opencode.git
cd clouddevcrew_plugin_opencode
npm install
npm run typecheck
```

Load the local directory in `opencode.jsonc`:

```jsonc
{
  "plugins": ["/absolute/path/to/clouddevcrew_plugin_opencode"]
}
```

The package contains:

```text
src/index.ts      server part: Devcrew API, device auth, RPC
src/rpc.ts        shared RPC contract
gui/plugin.toml   OpenCode Desktop GUI manifest
gui/init.ts       Devcrew side panel
```

## Security

- Device authorization only; no password or API key is stored in config
- The bearer token is stored in OpenCode plugin storage
- Tokens can be revoked from the Devcrew account later
- The plugin only reads tasks the signed-in user can already access
- API payload headers such as `Authorization` and `Cookie` are redacted by Devcrew

## Status

This is an early plugin. The OpenCode GUI plugin API is experimental and may change between releases.

## Task list

After sign-in, the panel lists tasks assigned to you in the selected workspace. Use the workspace dropdown at the top to switch workspaces, the search field to filter, and the refresh button to reload. If you assign yourself a task in Devcrew while OpenCode is open, it appears within a minute or when you refresh.

Clicking a task opens it in a drawer. **Start task** assigns the task to you if it is unassigned and reloads its context. **Show task context** displays the text the agent should read before working. Use **Sign out** in the panel header to clear the device token.