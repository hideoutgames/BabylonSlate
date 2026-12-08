# Agents Plan

Design for coding agents inside the Haptic editor: an **Agents** workspace where a person chats with an agent that reads, edits and tests the open project. None of it is built. It sits on the authoring core, MCP server and editor host of [cli-plan.md](cli-plan.md), which are built first. The first step of [Order](#order) writes the reference (`architecture/agents.md`); until then this file is the source of the decisions, and [engine-plan.md](engine-plan.md#agents-planned) points here.

Provider terms, store rules and protocol versions move quickly. Every statement in [Providers](#providers), [App Store](#app-store) and [Protocols](#protocols) is a constraint to recheck against its source before the step that depends on it is built.

## Scope

- In: an agent client behind an `AgentSessionPort`, the Agents workspace in two modes, agents running on the user's computer, agents on a paired computer reached from a tablet or phone with sessions continued across paired devices, a built-in agent that runs on the device, per-device connections and keys, custom agents and custom model endpoints.
- Out for now:
  - The web build. It has no secret store, and an HTTPS page cannot reach a plain-HTTP or `ws://` host on the local network. It stays out as Source Control does.
  - Provider-hosted cloud agents such as Devin's cloud sessions. They work on a Git repository in the provider's cloud and cannot reach the tool server. Devin is supported through its CLI on the user's computer.
  - Agents in exported games, and anything in the runtime. Game AI (behaviour trees, navigation) is unrelated.
  - Haptic-sold inference, a Haptic account for inference, usage metering or billing.
  - Background agents while the app is closed, and scheduled agents.
  - A terminal, or a shell interpreter on the device. The structured operations and the text-file tools cover the work, and a bundled interpreter is the largest App Store 2.5.2 exposure.
- Free: no Haptic-run server, proxy or relay. Inference is paid by each user to their own provider; keys and tokens go only to that provider.

## Module

- Agents are an editor-only module that can be removed without touching the engine: the runtime, player, exporter and every exported game know nothing about it.
- It is `@haptic/agents` (`AgentSessionPort`, the ACP client and transports, Haptic Agent's loop and model adapters, the session store, the fake agent and fake model server for tests; no React, Babylon or Capacitor) and one editor folder, `apps/editor/src/agents/` (the runtime provider, both UI modes, the agent permission UI, settings pages, the status bar item).
- The authoring core, the MCP server, `EditorAuthoringHost` and external MCP are not part of the module ([cli-plan.md](cli-plan.md#packages)). They stay when the module is removed.
- Native pieces (streaming HTTP, WebSocket, the desktop process channel, service discovery) are named for the capability, not for agents.
- The editor reaches the module through one lazy registration entry that contributes its chrome document, windows, side pane, settings rows, account section, status bar item and keybind commands. Those extension points become general registries where they are closed unions or literal lists today; no editor file outside the module imports from it or names it.
- A build flag leaves the module out entirely. `eslint.config.js` enforces the boundary both ways, and `apps/editor/src/boot-imports.test.ts` keeps the module out of the boot, home and editor routes' static imports.
- Agent preferences live in a store the module owns, not in `engineSettingsSchema`, so a build without the module carries no agent fields and does not drop a user's saved preferences.

## Model

Three roles, joined by two protocols.

| Role | What it is | Where it runs |
| --- | --- | --- |
| Agent | The loop that talks to a model and decides which tools to call | The user's computer, a paired computer, or the device (Haptic Agent) |
| Client | The Agents runtime and UI: sessions, prompts, streamed updates, permission answers | The editor |
| Tool server | `@haptic/mcp-server` over `EditorAuthoringHost` | The editor |

- Client and agent speak the **Agent Client Protocol** (ACP) behind `AgentSessionPort`, so the UI never branches on the agent and a protocol revision touches one adapter. Haptic Agent sits behind the same port.
- Every agent reaches the project through Haptic's **MCP** server, handed to it when the session starts. It is required: `.hasset` files are binary containers an agent's own file tools cannot edit, a paired computer cannot see the device's files, and only the editor host gives validation, undo and live updates. Users never see or configure it. Haptic does not implement ACP's client-side `fs/*` and `terminal/*` methods.
- Agents get the whole operation set of [cli-plan.md](cli-plan.md#operations): whatever a person can author in Haptic, an agent can. A missing capability is a defect.
- A session belongs to one project and one agent. The agent is fixed when the session starts and shown as a label, never as a control; another agent means a new session.
- An agent signed in with its provider's subscription (Claude Agent, Codex, Devin) offers only that provider's models, as the agent reports them. Haptic never routes such a session to another provider and never moves a subscription sign-in to another agent. Only Haptic Agent, which holds the user's own keys and endpoints, lists models from more than one provider, and it too keeps one provider per session.
- Model, effort and the agent's own modes are whatever the agent reports as session config options. The UI renders what it is given and hides the rest; it never hardcodes a model list.

## Where agents run

| Kind | Reach | Auth | Works on |
| --- | --- | --- | --- |
| Local agent | ACP over stdio to a process the desktop app starts | The agent's own sign-in or key, on that computer | Desktop |
| Paired computer | ACP over a WebSocket to the Agent Bridge on a Mac or PC | The agent's own, on that computer; a per-device token for the link | iPad, phone, desktop |
| Haptic Agent | In process, to a worker in the editor | An API key, a provider sign-in, or a custom endpoint | iPad, phone, desktop |

### Local agents

- The desktop main process starts only commands the user saved in settings, in a trusted project, from the editor's own window (`isEditorIpcSender`), with an argument array and no shell.
- Each agent runs in its own process group, so Stop, closing the session and quitting end the whole tree.
- Variables that mark a nested agent session are removed from the child's environment, so starting Haptic from an agent's terminal does not break the agent.
- Output that is not protocol JSON is tolerated; an authentication error becomes a sign-in prompt.
- The working directory is an empty scratch folder per session, the same on desktop and through the bridge. It steers the agent to Haptic's tools; it is not a sandbox. A request to use any tool of the agent's own (a shell command, a host file) always asks, naming the command.

### Agent Bridge

- A small first-party host on the user's computer: it starts ACP agents over stdio and serves them to paired devices over one WebSocket. It also carries MCP: the agent gets a loopback endpoint, and each tool call is forwarded to the device that drives the session, never to another device or to Desktop's own open project.
- The desktop editor hosts it (**Share Agents From This Computer**); `haptic bridge` runs it without Desktop later.
- It exists because ACP standardises only stdio today. When ACP's remote transport is stable the bridge speaks it.
- **Pairing:** the bridge has a self-signed certificate. The QR and the typed pairing string carry the certificate's fingerprint with a one-time code; the device pins the fingerprint before it sends anything. The pin survives an address change on the local network. A tailnet address with a public certificate is checked by the system instead.
- Each device gets its own revocable token, kept in its secret store. The bridge listens on the local network or tailnet interface only and rejects requests carrying a browser `Origin`.
- **Suspension:** when iOS or Android suspends the app mid-turn, the bridge holds pending tool calls and permission requests for a grace period and resumes on reconnect; after it, they fail with an error the agent can retry.

### Haptic Agent (on device)

- An agent loop in a module worker, for devices with no computer nearby. It follows the worker chunk rules ([architecture.md](architecture.md#bundle-chunk-and-worker-rules)).
- It calls the MCP server in process, with no wire protocol, and passes the operations to the model as function-calling definitions under the same permissions. No shell is bundled.
- **Model adapters:** Anthropic Messages (with prompt caching on the primer and tool definitions), OpenAI Responses, and OpenAI-compatible chat completions (Ollama, LM Studio, llama.cpp and similar) with a context size the user can set.
- All model traffic, cloud and local network alike, leaves through the native streaming HTTP channel, never the WebView: no CORS dependence, no header limits, and the desktop content security policy stays as it is.
- A model endpoint must support tool calling; the connection test checks it and says so.
- **Small contexts:** it starts with the Read and Knowledge groups and loads further groups when the model asks.
- **Safeguards:** tool output is truncated to a bound, the conversation is compacted near the context limit, rate-limit and overload responses back off, a stream can be aborted, and repeated identical failing calls stop the turn and ask the user.
- Small on-device models (Apple's on-device model, WebGPU models) have too little context for an editing loop and are not a target.

### Sessions across devices

- A session with an agent on a computer is hosted by that computer: the agent keeps its own state there, and the bridge keeps the transcript beside it and serves the session list. Every device paired with the computer sees the same sessions for the same project and can attach to one and continue it.
- One device drives a session at a time; the others may watch read-only. Taking over is explicit.
- Each device has its own copy of the project, and the agent edits the copy of the device that drives. On attach, Haptic compares the project id and Git commit with what the session last saw and warns when they differ; the agent is told the project changed and re-reads. Making the copies agree stays Source Control's job.
- The computer can revoke one device without touching the others.
- Haptic Agent's sessions stay on the device that ran them: moving them would need a sync service.

## Tool server

The MCP server and `EditorAuthoringHost` are specified in [cli-plan.md](cli-plan.md#editor-host): background edits to closed Scenes, revision checks, separate undo groups, the Auto-Save lease, lock handling. Agents add three ways to reach it, beside external MCP:

- **Local agents:** loopback Streamable HTTP in the desktop main process, with a per-session token and the `Origin` check. An agent that takes only stdio MCP servers gets a small stdio-to-loopback shim.
- **Paired devices:** tunnelled through the bridge to the driving device.
- **Haptic Agent:** in process.

What agents add on top of the host:

- **Session ledger:** each session records its tool calls with the document and the revisions before and after.
- **Undo Session Edits** steps back from the newest entry. An entry undoes only while its document is still at the revision the agent left and the entry is on top of that document's undo history. Where the user has edited since, or the entry has left the history, it stops and lists the documents; it never undoes the user's work.
- **Changes** lists every edit and opens its asset at the changed Actor, node or field. Edits outside undo (created, renamed, moved and deleted assets, text files) are marked so; Source Control reverts them.
- The user can select, move, rewire, edit, undo or delete what the agent made at any time, including while the agent is running. A write against a stale revision is refused and the agent re-reads.
- **Verification:** agents test with `simulate_scene_headless`, which never takes over the screen. `control_play` is for showing the user something and is refused while the user is in Play.
- **Screenshots:** `capture_viewport` is off until the user turns it on for a project and provider ([Settings and storage](#settings-and-storage)).

## Engine knowledge

Every agent learns Haptic from the same three sources, served by the MCP server ([cli-plan.md](cli-plan.md#reference-and-docs)), so none depends on what a model was trained on.

- **Primer:** a short text on how a Haptic project works, the rule that edits go through tools, and how to look things up. Provider agents receive it as the MCP server's instructions, as an appended system prompt where the agent offers that, and as an instructions file in the scratch folder; Haptic Agent receives it as its system prompt. A project's own `AGENTS.md` is appended only in a trusted project.
- **Docs:** `search_docs` and `read_doc` over the bundled guides. Nothing is fetched at run time.
- **Reference:** `lookup_reference` and `describe_reference` over the editor's own descriptors.

## Permissions

- Modes are Haptic's, offered to every agent and to external MCP callers: **Ask before edits** (default), **Auto-accept edits**, **Plan only** (Read and Knowledge only). An agent's own modes, where it reports any, appear beside them.
- Read and Knowledge operations never ask. Assets, Scenes, Graphs and Code, Run and Files operations ask according to the mode. Deleting an asset, changing project settings, `control_play` and writing a text file outside the project's asset folder always ask.
- A request names the asset and the change in editor terms (**Edit graph: PlayerCharacter › Event Graph, 4 nodes added**), offers **Allow Once**, **Always Allow** for that group in the session, and **Deny**, and can preview the change.
- **One prompt per call.** When an agent asks through ACP before calling a Haptic tool, the answer is carried to the tool call that follows, which then runs without asking again. When a call arrives with no earlier request, the server asks, sending progress notifications while it waits.
- Workspace Trust applies: agents are unavailable in an untrusted project.
- Text an agent reads from the project, a log or a model is data. It cannot change the mode or answer a request.

## Providers

No provider sign-in is built into Haptic unless the provider offers one to third-party apps. A subscription is used by running the provider's own agent, signed in by the user, on the user's computer.

| Provider | Subscription | API key | How |
| --- | --- | --- | --- |
| Anthropic (Claude) | Through Claude Agent on the user's computer, with the user's own sign-in there | Yes, in Haptic Agent | Anthropic does not let third-party apps offer Claude sign-in or route requests through plan credentials. An unmodified agent the user signs in to themselves is permitted. Haptic never sees, stores or forwards the sign-in. |
| OpenAI | Through Codex on the user's computer; inside Haptic only with **Sign in with ChatGPT** once Haptic is admitted | Yes, in Haptic Agent | Haptic has a paid tier, so it needs the commercial admission. Its tokens must stay in local protected storage, which the native secret stores satisfy. Codex's own app-server sign-in is not permitted for commercial products. |
| Cognition (Devin) | Through the Devin CLI on the user's computer, with the CLI's own sign-in | No | The CLI is an ACP agent. |
| Custom agent | The agent's own | The agent's own | Any ACP agent: a command on desktop, or an agent on a paired computer. |
| Custom model endpoint | None | Optional | An OpenAI-compatible base URL that drives Haptic Agent. |

- Sign-in for a local agent uses ACP's authentication methods: the agent signs in by itself, or Haptic opens the agent's own sign-in command in a terminal on that computer.
- Whether a provider counts such use against a subscription or against separate credits is the provider's decision and has changed before. Haptic promises neither, and a quota error offers the API-key route.
- Naming: Anthropic's agent is shown as **Claude Agent**, never as Claude Code. Provider names appear as text; no provider logo is drawn or bundled without the provider's brand permission ([no AI artwork](../rules/no-ai-artwork.md)).
- The agent list is seeded from the ACP registry's public JSON, read on demand; it shows the exact command before anything runs, and a user can add agents the registry lacks.
- Each connection shows a use-at-your-own-risk notice and the provider's name before first use, as Source Control's host links do.

## App Store

The iOS and iPadOS apps carry the constraints; the desktop and Android builds follow the same design.

| Guideline | Risk | Design answer |
| --- | --- | --- |
| 2.5.2 (no downloaded or executed code that changes the app) | An agent that writes game scripts. Apple has blocked updates to apps that generate and run software in the app. | No interpreter or shell is bundled. The agent edits the user's project through the commands the user has, and Play already runs project scripts. No feature of Haptic itself changes. |
| 2.3.1 (no hidden or undocumented features) | Agents are off by default. | The review notes name **Enable Agents**, where it is, and how to exercise it, on every submission. |
| 3.1.1 (in-app purchase) | Reviewers have rejected apps where a pasted API key unlocks paid functionality, and Haptic has a paid tier. | Agents are free and outside the paid tier; every connection is the user's own account. Paired computers involve no key in the app. API keys sit behind a build switch, so the iOS build can ship paired computers and custom endpoints alone if review rejects keys. |
| 5.1.2(i) (disclose and get permission before sharing data with third-party AI) | Prompts, project content and, where turned on, screenshots go to a provider. | A consent dialog names the provider and each kind of data before a project's first message to it, per project and provider. The privacy policy lists the providers. |
| 4.7 (chatbots and plug-ins not in the binary) | The agent list comes from a registry. | Agents run outside the app, on the user's computer. Nothing the registry names is downloaded into the app. |
| 1.2 (AI content apps need reporting) | Agent output is generated content. | A **Report a Problem** action on each conversation opens the provider's reporting page. |
| Local network privacy | Reaching a paired computer or a local model. | iOS: `NSLocalNetworkUsageDescription`, the bridge's Bonjour type in `NSBonjourServices`, `NSAllowsLocalNetworking`. Android: a network security configuration for local addresses and the permissions service discovery needs, kept to the minimum. Requests leave through native code, never the WebView. |

## Settings and storage

- **Engine Settings › Enable Agents** (per device, default off) shows the Agents workspace in every project opened on the device; off, nothing of the module runs. It needs a host with a secret store, so it is hidden on the web. `project.json` records nothing about agents.
- It is independent of **Allow External MCP Clients** ([cli-plan.md](cli-plan.md#live-editor)): either works with the other off.
- **Account › Agents** lists the device's connections, reachable with no project open: agents on this computer, paired computers, Haptic Agent's keys, sign-ins and endpoints, custom agents. Engine Settings holds the defaults: default agent, default permission mode, the UI mode last used, **Share Agents From This Computer**.
- **Screenshots** are a switch per project and provider, default off, named in the consent dialog.
- Keys, tokens and pairing secrets live in the platform `SecretStore` under one `agents:credentials` value, per device, sent only to their own origin, updated through a serialized read-modify-write as app settings are. Where Desktop has no OS keyring and keeps secrets for the session only, the page says so.
- Sessions and transcripts are stored per project in app data, outside the project folder, Git and device cloud backup: on the computer that runs the agent, or on the device for Haptic Agent. Where an agent can resume a session, Haptic resumes it; otherwise the transcript is read-only history.

## UI

Mockups of every surface, with the variations compared, are kept outside the repository. The decisions:

- **Runtime:** the agents runtime mounts in the editor route above the document workspace, so switching documents or an idle tab unmounting never drops a connection, a stream or a pending request.
- **Agents button:** pinned at the right end of the tab bar before Source Control, with a badge counting sessions that wait for an answer. On phones it is an icon button beside Source Control's.
- **Two modes, one runtime.** **Expand** and **Minimise** in the Conversation header switch between them without losing state, and the last mode used is remembered per device.
  - **Expanded:** Agents is its own chrome document, as Source Control is: the button is its tab, and the workspace holds **Sessions** (left), **Conversation** (centre) and **Changes** with **Activity** tabbed in (right).
  - **Minimised:** Agents is a resizable side pane beside the whole document workspace, outside DockView, so it stays put beside the Content Browser, every Scene mode and every asset editor. The button shows and hides it and is not a tab. Sessions are a dropdown in its header; Changes opens in the pane or switches to Expanded.
  - Phones use the expanded mode only, one window at a time with the bottom Window picker.
- **Sessions:** grouped by state (**Needs you**, **Working**, **Done**), one 28px row each: status dot, title, and the agent as a trailing label.
- **Composer:** one summary control (model, effort, mode) that opens a menu on desktop and a dialog on touch. The session's agent is a fixed label beside it. Context chips above the text (**Scene**, **Selection**, `@` assets). Send becomes Stop while a turn runs.
- **Model picker:** a new session picks agent then model from a nested menu that says where each agent runs and how it is paid; inside a session the picker lists only that agent's models.
- **Effort:** a ToggleGroup row inside the model menu, shown only when the agent reports an effort option, using the agent's own value names.
- **Status bar:** the count of running agents; nothing polls.
- Built from the catalog: `DropdownMenu`, `NestedMenu`, `SearchDialog`, `Dialog`, `ToggleGroup`, the resizable panels, `TreeView` rows, `WindowedList`, `SelectableText`, `Empty`, `MessageDetails`, and `@` mentions offered the way Rich Text tags are: a pure suggestion function feeding a completion list. New kit pieces (conversation list, tool call row, permission request, composer) join [components.md](components.md) and the Component Gallery.

## Protocols

- **ACP** is the client-to-agent protocol, isolated in the `AgentSessionPort` adapter. The adapter is written against the stable version and negotiates the next one where an agent offers it; that version renames session loading and authentication and replaces modes with config options.
- Capabilities are read, never assumed: whether an agent takes an HTTP MCP server or only stdio, and whether it accepts an appended system prompt.
- **MCP** is the agent-to-editor protocol: Streamable HTTP on desktop, tunnelled through the bridge, and in process.
- Codex's app-server protocol and A2A are not used: Codex is reached through its ACP adapter, and A2A is for delegating to an independent agent, not for driving one.
- Tests use a scripted fake ACP agent and a fake model server; no test needs a provider account, a key or a network.

## Engine integration points

What exists today and what each part must change. Check these against the code before building; they are a starting map, not a contract.

- **Registries:** chrome documents (`ChromeDocumentKind` in `packages/core/src/document.ts`, `pinStickyTabs` in `apps/editor/src/services/document-service.ts`, `apps/editor/src/components/editor-chrome-bar.tsx`, `chrome-document-icon.tsx`), windows and panels (`apps/editor/src/shell/window-catalog.ts`, `panel-registry.tsx`, `components/document-workspace.tsx`; follow [DockView asset editor tabs](../rules/dockview-editor-tabs.md)), settings (`apps/editor/src/lib/settings-catalog.ts`, `lib/settings-search.ts`, `components/engine-settings-form.tsx`, `components/settings-modal.tsx`), the account section (`components/homepage-account-center.tsx`), the status bar and keybinds are closed unions and literal lists today.
- **Side pane and runtime:** `EditorLayout` in `apps/editor/src/routes/editor-route.tsx` has no slot beside the document workspace; the chrome bar needs a pinned button that is not a document tab.
- **Undo:** `EditSession` caps each document's history (`packages/edit/src/session.ts`), which is why the ledger checks that an entry is still there.
- **Secrets:** `SecretStore` (`packages/vfs/src/secret-store.ts`) as Source Control's `CredentialStore` uses it; the serialized update of app settings (`packages/vfs/src/app-settings.ts`); `apps/desktop/src/desktop-secret-store.ts` for the session-only case; the link warning (`components/use-host-link.tsx`).
- **Streaming HTTP and sockets:** `NativeHttp` carries whole bodies only (`packages/vfs/src/native-http-port.ts`). A streaming channel and a WebSocket with certificate pinning are new on each host: Electron IPC, an iOS plugin, an Android plugin.
- **Local processes:** the desktop main process starts nothing today (`apps/desktop/src/main.ts`, `preload.ts`). Report and sign-in pages join the allowlist of `externalOpenUrl` (`apps/desktop/src/packaged-security.ts`).
- **Mentions:** Rich Text tag completion is a pure function (`packages/editor-kit/src/markup-autocomplete.ts`) behind the Text Editor's completion source (`apps/editor/src/components/markup-completion.ts`); `@` asset mentions follow the same split.
- **Docs:** `docs/editor/agents.md` and `docs/editor/settings.md` change with each step; `architecture/agents.md` holds the built design.

## Order

Starts after [cli-plan.md](cli-plan.md#order) reaches its live-editor gate, where an external MCP client already edits an open project.

1. Design: `architecture/agents.md`.
2. The module seam: the registries, the build flag, the settings store, the lint and boot-import boundaries. Then `@haptic/agents`: the port, the ACP client, the in-process transport, the session store and ledger, the fake agent.
3. The UI against the fake agent: the runtime, Expanded and Minimised modes, the composer and pickers, permissions with the single prompt, Changes and Undo Session Edits, settings, the account section, the consent dialog, **Report a Problem**.
4. Local agents on desktop: the process channel, stdio transport, loopback MCP and the stdio shim, the registry list, the agent's own sign-in.
5. Gate: on desktop, a real local agent edits an open Class, a closed Scene and a Code asset, tests with a headless simulation, yields to a concurrent user edit, and is rolled back with Undo Session Edits.
6. Native streaming HTTP and WebSocket; the Agent Bridge with pairing, routing to the driving device, sessions across devices and the suspension grace period; the workspace on iPad, then phone, then Android.
7. Haptic Agent: the worker, the model adapters, small-context loading, the safeguards, API keys behind the build switch, custom endpoints on the local network.
8. Later: `haptic bridge`, and Sign in with ChatGPT if Haptic is admitted.

## Open decisions

| Decision | Recommendation |
| --- | --- |
| API keys in the iOS app | Ship them behind the build switch, and remove them from iOS alone if review rejects; paired computers remain |
| Bridge distribution | Inside the desktop editor first; `haptic bridge` afterwards |
| Shared project instructions file | `AGENTS.md` at the project root, the name most agents already read |
| Android | Same design as iOS; after iPad and phone |
| Sign in with ChatGPT | Apply once Haptic Agent works with keys; do not block on it |
| Suspension grace period | Long enough for a notification round trip; set from measurements on iPad |
