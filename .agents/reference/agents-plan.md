# Agents Plan

Design for coding agents inside the Haptic editor: a pinned **Agents** tab where a person chats with an agent that reads and edits the open project. None of it is built. The first step of [Order](#order) writes the reference (`architecture/agents.md`) and the tool contract; until then this file is the source of the decisions, and [engine-plan.md](engine-plan.md#agents-planned) points here.

Provider terms, store rules and protocol versions move quickly. Every statement in [Providers](#providers), [App Store](#app-store) and [Protocols](#protocols) is a constraint to recheck against its source before the step that depends on it is built.

## Scope

- In: an agent client speaking JSON-RPC, a Haptic tool server agents call to read and edit the project, the pinned Agents tab (sessions, conversation, changes), agents running on the user's computer, agents on another computer reached from a tablet or phone with sessions continued across paired devices, a built-in agent that runs on the device, per-device connections and keys, custom agents and custom model endpoints.
- Out for now:
  - The web build. It has no secret store, and an HTTPS page cannot reach a plain-HTTP or `ws://` host on the local network. It stays out as Source Control does.
  - Provider-hosted cloud agents such as Devin's cloud sessions. They work on a Git repository in the provider's cloud and cannot reach the tool server. Devin is supported through its CLI on the user's computer.
  - Agents in exported games, and anything in the runtime. Game AI (behaviour trees, navigation) is unrelated.
  - Haptic-sold inference, a Haptic account for inference, usage metering or billing.
  - Background agents while the app is closed, and scheduled agents.
  - A general terminal. The on-device shell is a tool for the agent, not a user-facing window.
  - Python, JavaScript or native code execution in the on-device shell.
- Free: no Haptic-run server, proxy or relay. Inference is paid by each user to their own provider; keys and tokens go only to that provider.

## Module

- Agents are an editor-only module that can be removed without touching the engine: the runtime, player, exporter and every exported game know nothing about it.
- All of it lives in `@haptic/agents` (protocol, transports, sessions, tool contract, model adapters; no React, no Babylon) and one editor feature folder (`apps/editor/src/agents/`: the tab, windows, settings pages, tool server). Native pieces (the streaming and socket plugins, the desktop process channel) are named for the capability, not for agents, and stay useful without the module.
- The editor reaches the module through one registration call that contributes its chrome document, windows, settings category, account section, status bar item and keybind commands. Those extension points are added to the editor as general ones where they are hardcoded today; no editor file outside the module imports from it or names it.
- A build flag leaves the module out of a build entirely; with it off, no agent code, dependency or setting ships. `eslint.config.js` enforces the boundary in both directions: nothing imports the module, and the module imports only public editor services.
- The module holds no engine behaviour of its own. Everything an agent does is a call to a service the editor already exposes, so removing the module removes no capability from the editor.

## Model

Three roles, joined by two protocols.

| Role | What it is | Where it runs |
| --- | --- | --- |
| Agent | The loop that talks to a model and decides which tools to call | The user's computer, a paired computer, or the device (the built-in agent) |
| Client | The Agents tab: sessions, prompts, streamed updates, permission answers | The editor |
| Tool server | Haptic's project tools: assets, Scenes, graphs, Play, logs, files | The editor |

- Client and agent speak the **Agent Client Protocol** (ACP): JSON-RPC 2.0 with `initialize`, `session/new`, `session/prompt`, `session/update`, `session/request_permission` and `session/set_config_option`. Every agent, the built-in one included, sits behind this one interface, so the tab never branches on the agent.
- The agent reaches the project through Haptic's **MCP** server, handed to it at `session/new`. It is required, not optional: `.hasset` files are binary containers an agent's own file tools cannot edit, a paired computer cannot see the device's files at all, and only the editor's services give validation, undo and live updates. It is also the one way the provider agents accept a host's tools. Users never see or configure it. Haptic does not implement ACP's client-side `fs/*` and `terminal/*` methods: the next ACP version removes them in favour of MCP servers, and the project is not always a folder the agent can see.
- A session belongs to one project and one agent. The agent is fixed when the session starts and shown as a label, never as a control; another agent means a new session.
- An agent signed in with its provider's subscription (Claude Agent, Codex, Devin) offers only that provider's models, as the agent reports them. Haptic never routes such a session to another provider, and never moves a subscription sign-in to a different agent. Only Haptic Agent, which holds the user's own keys and endpoints, lists models from more than one provider, and it too keeps one provider per session.
- Model, effort and permission mode are whatever the agent reports as session config options (categories `model`, `thought_level`, `mode`). The tab renders the options it is given and hides the rest; it never hardcodes a model list.

## Where agents run

| Kind | Reach | Auth | Works on |
| --- | --- | --- | --- |
| Local agent | ACP over stdio to a process the desktop app starts | The agent's own sign-in or key, on that computer | Desktop |
| Paired computer | ACP over a WebSocket to the Agent Bridge on a Mac or PC | The agent's own, on that computer; the pairing secret for the link | iPad, phone, desktop |
| Built-in agent (**Haptic Agent**) | ACP in process, to a worker in the editor | An API key, a provider sign-in, or a custom endpoint | iPad, phone, desktop |

### Agent Bridge

- A small first-party program for the user's computer: it starts ACP agents over stdio and serves them to a paired Haptic device over one WebSocket. It also carries the device's MCP tool calls: the bridge gives the agent a loopback MCP endpoint and forwards each call over the same socket to the editor.
- The desktop editor hosts the bridge too (**Share Agents From This Computer**), so a second device needs no extra install where Haptic already runs.
- It exists because ACP standardises only stdio today. When ACP's remote transport (Streamable HTTP and WebSocket) is stable, the bridge speaks it and custom remote agents connect without the bridge.
- Pairing: the computer shows a code and a QR; the device stores the resulting secret in its secret store. The bridge is found by Bonjour or a typed address. Every message is authenticated with the secret; the bridge binds to the local network only and accepts one origin per pairing.
- Encryption on a plain local network needs a decision ([Open decisions](#open-decisions)); a tailnet address with its own certificate works without one.
- The agent's working directory on the computer is an empty scratch folder. The project stays on the device and is reached only through the tool server, so nothing is copied and no Git remote is needed.

### Haptic Agent (on device)

- An agent loop in a Web Worker, behind the same ACP interface, for devices with no computer nearby.
- Model adapters: Anthropic Messages, OpenAI Responses, and OpenAI-compatible chat completions (Ollama, LM Studio, llama.cpp and similar).
- Tools: the Haptic tool server, plus a shell.
- **Shell:** [just-bash](https://justbash.dev), a bash interpreter written in TypeScript with its commands reimplemented in TypeScript (grep, sed, awk, jq, find, diff and the like). It starts no process and runs no native binary, so it works in a WebView.
  - Its filesystem is a Haptic adapter over `ProjectStorage`, scoped to the project folder; writes go through the same pending-write path as the tool server's file tool.
  - Network is left off: no `curl`. The agent fetches nothing by itself.
  - Only the browser build is used: no Python, JavaScript or SQLite runtimes.
  - Limits are set per call (command count, output size, run time), and each call starts with fresh shell state.
  - It is an interpreter, not an isolation boundary; the scope and the permission prompts are the boundary.
  - just-bash is beta software under Apache-2.0. Pin it, vendor it behind a `ShellPort`, and keep the agent usable without it.
- Haptic Agent uses no MCP wire protocol: it calls the tool server directly in process and passes the same tool contract to the model as function-calling definitions, under the same permissions. A full agent that happens to use a local model is a local agent and gets the tools through MCP like any other.
- A model endpoint must support tool calling; the connection test checks it and says so. For models with little context, Haptic Agent starts with a core tool set (read, search, the reference lookups) and loads further tool groups when the model asks for them.
- Small on-device models (Apple's on-device model, WebGPU models) have too little context for an editing loop and are not a target.

### Sessions across devices

- A session with an agent on a computer is hosted by that computer: the agent keeps its own session state there, and the bridge keeps the transcript beside it and serves the session list. Every device paired with the computer sees the same sessions for the same project and can attach to one and continue it.
- One device drives a session at a time; the others may watch it read-only. Taking over is explicit.
- Each device has its own copy of the project, and the agent edits the copy of the device that drives. On attach, Haptic compares the project id and Git commit with what the session last saw and warns when they differ; the agent is told the project changed and re-reads. Making the copies agree stays Source Control's job.
- Each device has its own pairing secret, and the computer can revoke one device without touching the others.
- Haptic Agent's sessions stay on the device that ran them: moving them would need a sync service, which is out of scope.

## Providers

No provider sign-in is built into Haptic unless the provider offers one to third-party apps. A subscription is used by running the provider's own agent, signed in by the user, on the user's computer.

| Provider | Subscription | API key | How |
| --- | --- | --- | --- |
| Anthropic (Claude) | Through Claude Agent on the user's computer, with the user's own sign-in there | Yes, in Haptic Agent | Anthropic does not let third-party apps offer Claude sign-in or route requests through plan credentials. An unmodified agent the user signs in to themselves is permitted. Haptic never sees, stores or forwards the sign-in. |
| OpenAI | Through Codex on the user's computer; inside Haptic only with **Sign in with ChatGPT** once Haptic is admitted to that programme | Yes, in Haptic Agent | Sign in with ChatGPT is OAuth with PKCE; its tokens must stay in local protected storage, which the native secret stores satisfy. Codex's own app-server sign-in is not permitted for commercial or hosted products. |
| Cognition (Devin) | Through the Devin CLI on the user's computer, with the CLI's own sign-in | No | The CLI is an ACP agent. Devin's cloud sessions are out of scope. |
| Custom agent | The agent's own | The agent's own | Any ACP agent: a command on desktop, or an agent on a paired computer. |
| Custom model endpoint | None | Optional | An OpenAI-compatible base URL that drives Haptic Agent. |

- Sign-in for a local agent uses ACP's authentication methods: the agent signs in by itself, or Haptic opens the agent's own sign-in command in a terminal window on that computer. Haptic implements nothing provider-specific for it.
- Naming: Anthropic's agent is shown as **Claude Agent**, never as Claude Code. Provider names appear as text; no provider logo is drawn or bundled without the provider's brand permission ([no AI artwork](../rules/no-ai-artwork.md)).
- The agent list is seeded from the ACP registry's public JSON, read on demand; a user can add agents the registry lacks.
- Each connection shows a use-at-your-own-risk notice and the provider's name before first use, as Source Control's host links do.

## App Store

The iOS and iPadOS apps carry the constraints; the desktop and Android builds follow the same design.

| Guideline | Risk | Design answer |
| --- | --- | --- |
| 2.5.2 (no downloaded or executed code that changes the app) | An on-device shell and an agent that writes game scripts. Apple has blocked updates to apps that generate and run software in the app. | The shell is an interpreter shipped in the bundle; it downloads nothing, installs nothing and has no network. The agent edits the user's project through the same commands the user has, and Play already runs project scripts. No feature of Haptic itself changes. |
| 3.1.1 (in-app purchase) | Reviewers have rejected apps where a pasted API key unlocks paid functionality. | Haptic sells and gates nothing: agents are a free feature and every connection is the user's own account. Paired computers involve no key in the app. If review rejects keys on iOS, the iOS build ships paired computers and custom endpoints only; the design does not depend on keys. |
| 5.1.2(i) (disclose and get permission before sharing data with third-party AI) | Prompts and project content go to a provider. | A consent dialog names the provider and what is sent before a project's first message to it, per project and provider. The privacy policy lists the providers. |
| 4.7 (chatbots and plug-ins not in the binary) | The agent list comes from a registry. | Agents run outside the app, on the user's computer. Nothing the registry names is downloaded into the app. |
| 1.2 (AI content apps need reporting) | Agent output is generated content. | A **Report a Problem** action on each conversation opens the provider's reporting page. |
| Local network privacy | Reaching a paired computer or a local model. | `NSLocalNetworkUsageDescription`, the bridge's Bonjour type in `NSBonjourServices`, and `NSAllowsLocalNetworking`. Requests leave through native code, never the WebView, which blocks plain-HTTP requests from the app's page. |

## Tool server

- One MCP server, exposed three ways: loopback Streamable HTTP in the desktop main process for local agents (a per-session token and an `Origin` check), tunnelled through the Agent Bridge for paired computers, and called directly in process by Haptic Agent.
- Agents get the whole editor, not a subset: whatever a person can make or change in Haptic, an agent can. That means every asset type (create, edit, rename, move, delete), Scenes and their Actors and components, every graph kind, Scene Layers, settings, importing files already in the project, compiling and Play. A capability missing from the tool server is a defect, and the contract is generated from the editor's own descriptors so it cannot drift.
- Tools are editor operations, not raw file writes, wherever an operation exists:

| Group | Tools |
| --- | --- |
| Read | List and search assets, read an asset as structured data, read a Scene's Actors and components, read a graph's nodes and links, read project and scene settings, read the Output Log and compile results |
| Edit | Create, rename, move and delete assets; change Scene Actors and components; change graph nodes, links, variables and functions; change settings |
| Run | Compile, Play a scene for a bounded time, stop, run a console command |
| Files | Read and write text files in the project folder, for content with no editor operation |
| Context | The current selection, the open documents, the active Scene |
| Knowledge | Search and read the bundled docs; list and describe node types, components, asset types and settings |

- Every edit goes through `DocumentEditingService` (`applySceneChange`, `applyGraphChange`, `applyAssetDocumentChange`) or the asset registry, exactly as the user's edits do. Agent edits are therefore validated, undoable where the user's are, visible live in open editors, saved by Save All, and shown by Source Control. An agent never writes `.hasset` bytes directly.
- An agent's edits in one session form one undo group per approved tool call, and **Undo Session Edits** steps back through them.
- The user stays in control of the result. Agent edits appear live in the open Scene, graph and asset editors; each one is listed in **Changes** and opens its asset at the changed Actor, node or field; the user can select, move, rewire, edit, undo or delete what the agent made at any time, the same as their own work, including while the agent is still running.
- The agent and the user share one project state. Before each tool call the agent's view of an asset is checked against the editor's; if the user changed it meanwhile, the tool reports the current state instead of overwriting it, and the agent continues from there.
- The tool contract is versioned with the engine and generated from the same descriptors as the editor (engine components, node catalog), so a new component or node is available to agents without separate work.

## Engine knowledge

Every agent learns Haptic from the same three sources, all served by the tool server, so none depends on what a model was trained on.

- **Primer:** a short text on how a Haptic project works (assets, Scenes, Classes, graphs), the rule that edits go through tools, and how to look things up. Provider agents receive it as the MCP server's instructions and as an instructions file written into their scratch working folder; Haptic Agent receives it as its system prompt. The project's shared instructions file is appended to it.
- **Docs:** the user docs in `docs/` are packed into the editor build and reached through **Search Docs** and **Read Doc** tools. They match the engine version and work offline and on every host. Docs are searched on demand, never loaded whole.
- **Reference:** lookup tools generated from the editor's descriptors list and describe node types, components, asset types and settings with their pins, properties and defaults. They read what the editor uses, so they cannot go stale.
- The primer and docs are data shipped with the build. Nothing is fetched from the docs site at run time.

## Permissions

- Permission modes are Haptic's, offered to every agent: **Ask before edits** (default), **Auto-accept edits**, **Plan only** (read tools only). An agent's own modes, where it reports any, appear beside them.
- Read tools never ask. Edit, Run and Files tools ask according to the mode; deleting assets, changing project settings and writing outside `Content/` always ask.
- A request names the asset and the change in editor terms (**Edit graph: PlayerCharacter › Event Graph, 4 nodes added**), offers **Allow Once**, **Always Allow** for that kind in the session, and **Deny**, and can preview the change.
- Workspace Trust applies: agents are unavailable in an untrusted project.
- A locked asset (Git LFS lock held by someone else) refuses the edit, as it does for the user.
- Text an agent reads from the project, a log or a model endpoint is data. It cannot change the mode or answer a permission request.

## Settings and storage

- **Engine Settings › Agents › Enable Agents** (per device, default off) shows the Agents tab in every project opened on the device. The tab also needs a host with a secret store, so it is hidden on the web. This differs from Source Control, whose tab follows a project setting: agents are a personal tool, and `project.json` records nothing about them.
- **Account › Agents** lists the device's connections, reachable with no project open: agents on this computer, paired computers, Haptic Agent's keys and sign-ins, custom agents and endpoints. **Engine Settings › Agents** holds the defaults: default agent, default permission mode, the on-device shell switch.
- Keys, tokens and pairing secrets live in the platform `SecretStore` under one `agents:credentials` value, per device, sent only to their own origin. Nothing secret reaches `project.json`, the project folder or a log.
- Sessions and transcripts are stored per project in app data, outside the project folder and outside Git: on the computer that runs the agent ([Sessions across devices](#sessions-across-devices)), or on the device for Haptic Agent. Where an agent can resume a session, Haptic resumes it; otherwise the transcript is read-only history.
- A project may hold shared, non-secret agent instructions in a text file at its root that Haptic passes to every agent. Its name is an [open decision](#open-decisions).

## UI

Mockups of every surface, with the variations compared, are kept outside the repository. The decisions:

- **Agents button:** pinned at the right end of the tab bar before Source Control, with a badge counting sessions that wait for an answer. On phones it is an icon button beside Source Control's. What it does depends on the mode.
- **Two modes, one system.** The same sessions, conversation and composer show in either; **Expand** and **Minimise** buttons in the Conversation header switch between them, and the last mode used is remembered per device in Engine Settings.
  - **Expanded:** Agents is its own chrome document, as Source Control is: the button is its tab, and the workspace holds **Sessions** (left), **Conversation** (centre) and **Changes** with **Activity** tabbed in (right).
  - **Minimised:** Agents is one window docked in whichever document is open, so the Scene, graph or asset stays visible and editable beside it. The button shows and hides that window and is not a tab. Sessions are a dropdown in the window's header, and Changes opens from it.
  - Phones use the expanded mode only, one window at a time with the bottom Window picker.
- **Sessions:** grouped by state (**Needs you**, **Working**, **Done**), one 28px row each: status dot, title, and the agent as a trailing label.
- **Composer:** one summary control (model, effort, mode) that opens a menu, or a bottom Sheet on touch, holding the agent's config options. The session's agent is a fixed label beside it, not a choice. Context chips above the text (**Scene**, **Selection**, `@` assets). Send becomes Stop while a turn runs.
- **Model picker:** a new session picks agent then model from a nested menu that says where each agent runs and how it is paid; inside a session the picker lists only that agent's models.
- **Effort:** a ToggleGroup row inside the model menu, shown only when the agent reports an effort option, using the agent's own value names.
- **Status bar:** the count of running agents; nothing polls.
- Built from the catalog: `DropdownMenu`, `NestedMenu`, `SearchDropdown`, `ToggleGroup`, `Sheet`, `TreeView` rows, `WindowedList`, `MarkupAutocompleteTextarea`, `Empty`, `MessageDetails`. New kit pieces (conversation message list, tool call row, permission request, composer) join [components.md](components.md) and the Component Gallery.

## Engine integration points

What exists today and what each part must change. No agent, RPC or MCP code exists anywhere yet. Check these against the code before building; they are a starting map, not a contract.

- **Minimised mode:** a window offered in every document kind's window list (`window-catalog.ts`, `listDockWindows`), shown and hidden from the chrome bar rather than from the Windows menu alone; the chrome bar needs a pinned button that is not a document tab. The mode is a field in `engineSettingsSchema`.
- **Tab:** `ChromeDocumentKind` and the chrome ids (`packages/core/src/document.ts`), `pinStickyTabs` and a `setAgentsTab` beside `setSourceControlTab` (`apps/editor/src/services/document-service.ts`), the pinned-end tab and the phone button (`apps/editor/src/components/editor-chrome-bar.tsx`), the icon (`chrome-document-icon.tsx`), the document kind and window lists (`apps/editor/src/shell/window-catalog.ts`), the workspace branch (`components/document-workspace.tsx`) and a lazy panel family (`shell/panel-registry.tsx`). Follow [DockView asset editor tabs](../rules/dockview-editor-tabs.md).
- **Settings:** `engineSettingsSchema` (`packages/vfs/src/app-settings.ts`), `ENGINE_CATEGORIES` and `ENGINE_GROUPS` (`apps/editor/src/lib/settings-catalog.ts`), `ENGINE_SETTING_FIELDS` (`lib/settings-search.ts`), a lazy page in `components/engine-settings-form.tsx`, the host filter in `components/settings-modal.tsx`, and a section in `components/homepage-account-center.tsx`.
- **Secrets:** `SecretStore` (`packages/vfs/src/secret-store.ts`) as Source Control's `CredentialStore` uses it (`packages/source-control/src/credentials.ts`); the origin rule of `authorizedHttp`; the link warning (`components/use-host-link.tsx`).
- **Streaming HTTP:** `NativeHttp` carries whole bodies only (`packages/vfs/src/native-http-port.ts`). Model APIs stream. The provider APIs answer CORS, so the WebView's `fetch` can stream from them; local-network endpoints and the bridge socket need a native streaming channel and a native WebSocket (a Capacitor plugin on iOS and Android, an IPC stream on desktop).
- **Local processes:** the desktop main process starts nothing today. Local agents need a checked channel that starts only commands the user added in settings, with the loopback MCP endpoint beside it (`apps/desktop/src/main.ts`, `preload.ts`).
- **Edits:** `DocumentEditingService` (`apps/editor/src/services/document-editing-service.ts`) and `EditSession` (`packages/edit/src/session.ts`) already carry every edit; the extension host (`apps/editor/src/lib/editor-extension-host.ts`) is the nearest existing operations API and shares its asset operations with the tool server. Asset create, move and delete are outside undo today; agents inherit that.
- **Files:** `ProjectStorage` (`packages/core/src/storage-port.ts`) and `ProjectService.withExclusiveWrites` (`apps/editor/src/services/project-service.ts`). The shell's filesystem adapter and the Files tools sit on the pending-write overlay.
- **Workers:** Haptic Agent and the shell run in a module worker like the import and diff workers; the tool server stays on the page, where the editing services live.
- **Packages:** a new `@haptic/agents` and the editor feature folder ([Module](#module)), with the bridge as its own small app. Chrome documents, window lists, settings categories and account sections are closed unions and literal lists today; the module needs them to accept registered entries.
- **Bundled docs:** the docs site (`apps/docs`) is a separate app and the editor carries no docs today; a build step packs `docs/` into a lazily loaded editor asset with a search index.
- **Docs:** `docs/editor/agents.md` and `docs/editor/settings.md` change with each step; `architecture/agents.md` holds the built design.

## Protocols

- **ACP** is the client-to-agent protocol. The client is written against its stable version and isolates the wire types, since the next version renames session loading and authentication and removes modes in favour of config options.
- **MCP** (Streamable HTTP, and in process) is the agent-to-editor protocol.
- Codex's app-server protocol and A2A are not used: Codex is reached through its ACP adapter, and A2A is for delegating to an independent agent, not for driving one.
- Tests use a scripted fake ACP agent and a fake model endpoint; no test needs a provider account, a key or a network.

## Order

1. Design and tool contract: `architecture/agents.md`.
2. The module seam: registered chrome documents, windows, settings and account sections, the build flag, the lint boundary. Then `@haptic/agents`: ACP client, the in-process transport and a scripted fake agent.
3. Tool server: Read, Context and Knowledge tools with the primer and bundled docs, then Edit tools through the editing services, with permissions.
4. The Agents tab on desktop in expanded mode: Sessions, Conversation, Changes, the composer and pickers, against the fake agent. Then minimised mode and the remembered switch.
5. Local agents on desktop: stdio transport, loopback MCP, the registry list, the agent's own sign-in.
6. Gate: on desktop, a local agent adds a variable and graph nodes to a class, the user undoes them, and Source Control shows the saved change.
7. Agent Bridge and pairing; native WebSocket; the tab on iPad and phone; sessions hosted on the computer and continued across paired devices.
8. Haptic Agent: model adapters with API keys, streaming, the consent dialog.
9. The on-device shell.
10. Custom model endpoints on the local network.
11. Sign in with ChatGPT, if Haptic is admitted.

## Open decisions

| Decision | Recommendation |
| --- | --- |
| API keys in the iOS app | Ship them, and be ready to remove them from iOS alone if review rejects; paired computers remain |
| Bridge encryption on a local network | A self-signed certificate pinned at pairing, so traffic is encrypted without a public certificate |
| Bridge distribution | Inside the desktop editor first; a standalone command for computers without Haptic afterwards |
| Shared project instructions file | `AGENTS.md` at the project root, the name most agents already read |
| Android | Same design as iOS; after iPad |
| Sign in with ChatGPT | Apply once Haptic Agent works with keys; do not block on it |
| Run tools while the user is in Play | Refuse, and say why; one Play session exists |
