import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, FolderGit2Icon } from "lucide-react";
import { isOk, redactUrlCredentials, stripRepositoryUrlCredentials, holdsSearchWords, searchWords } from "@haptic/core";
import { isSyncError, parseRepositoryUrl } from "@haptic/source-control";
import type { HostRepository } from "@haptic/source-control/host-api";
import { SearchInput } from "@haptic/editor-kit";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { Progress } from "@haptic/ui/components/progress";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import type { CloneProjectRequest } from "../context/document-context-types";
import { addressSignInNotice, agoLabel, bytesLabel } from "../lib/source-control-labels";
import { TransferBytes, useTransferBytes } from "../lib/transfer-bytes";
import type { TransferMonitor } from "../services/source-control-sync";
import { signInPromptFor } from "../services/source-control-service";
import { DialogReason } from "./dialog-reason";
import { useNativeHomepageAccount } from "./homepage-account-context";
import {
  API_HOSTS,
  projectNameFor,
  URL_HOST_ICON,
  useHostAccount,
  type ApiHost,
} from "../lib/source-control-host-accounts";
import { createProjectNameIssue, freeProjectName } from "../lib/create-project";
import { HostAccountState } from "./source-control-host-account";

type CloneHost = ApiHost | "url";

/** The running clone and the bytes received so far; re-renders on its own as they grow. */
function CloneProgress({ received }: { received: TransferBytes }) {
  const bytes = useTransferBytes(received);
  return (
    <div role="status" className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="clone-progress">
      <span>Cloning{bytes > 0 ? `: ${bytesLabel(bytes)} received` : "…"}</span>
      <Progress value={null} aria-label="Cloning" />
    </div>
  );
}

/**
 * Clone Project (project browser): a repository from GitHub or GitLab (the
 * signed-in account's list, searchable) or by URL, its branch and a project
 * name, cloned into app storage and opened in Integrated mode.
 */
export default function CloneProjectDialog({
  open,
  onOpenChange,
  existingNames,
  onClone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The folder names and the shown names of the listed projects. */
  existingNames: readonly string[];
  /** Rejects with a `cancelled` `SyncError` once `signal` aborts (the folder is gone by then). */
  onClone: (request: CloneProjectRequest, transfer: TransferMonitor, signal: AbortSignal) => Promise<void>;
}) {
  const [host, setHost] = useState<CloneHost>("github");
  const [typedUrl, setTypedUrl] = useState("");
  const [credentialsRemoved, setCredentialsRemoved] = useState(false);
  // Sign-in details typed into the address are never sent on or stored: the host's sign-in or token supplies them.
  const typedAddress = stripRepositoryUrlCredentials(typedUrl);
  const typedLocation = host === "url" ? parseRepositoryUrl(typedAddress.url) : null;
  const origin = host === "url" ? typedLocation?.origin ?? null : API_HOSTS[host].origin;
  const { credential, api } = useHostAccount(origin);
  const [repositories, setRepositories] = useState<{ items: HostRepository[]; loading: boolean; error: string | null }>({ items: [], loading: false, error: null });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<HostRepository | null>(null);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [branch, setBranch] = useState("main");
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [cloning, setCloning] = useState(false);
  // Requests end far more often than the label needs to change: only the progress line reads this.
  const [received] = useState(() => new TransferBytes());
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef<AbortController | null>(null);
  // Returning from the browser after sign-in, or a long clone, must not unmount the dialog on mobile.
  const holdSessionCheck = useNativeHomepageAccount()?.profile.holdSessionCheck;

  useEffect(() => {
    setSelected(null);
    setRepositories({ items: [], loading: false, error: null });
    if (host === "url" || !api) return;
    let alive = true;
    setRepositories({ items: [], loading: true, error: null });
    void api.repositories().then((result) => {
      if (!alive) return;
      setRepositories(isOk(result)
        ? { items: result.value, loading: false, error: null }
        : { items: [], loading: false, error: result.error.message });
    });
    return () => {
      alive = false;
    };
  }, [api, host]);

  useEffect(() => {
    setBranches(null);
    if (!selected || !api) return;
    setBranch(selected.defaultBranch);
    let alive = true;
    void api.branches(selected.name).then((result) => {
      if (alive && isOk(result)) setBranches(result.value);
    });
    return () => {
      alive = false;
    };
  }, [api, selected]);

  const repositoryPath = host === "url" ? typedLocation?.path ?? "" : selected?.name ?? "";
  useEffect(() => {
    // Not while it clones: the clone's own folder may join the list.
    if (!nameEdited && !cloning) setName(freeProjectName(projectNameFor(repositoryPath), existingNames));
  }, [cloning, existingNames, nameEdited, repositoryPath]);

  const visible = useMemo(() => {
    const words = searchWords(query);
    return repositories.items.filter((repository) => holdsSearchWords(repository.name.toLowerCase(), words));
  }, [query, repositories.items]);

  const repositoryUrl = host === "url" ? (typedLocation ? typedAddress.url : "") : selected?.repositoryUrl ?? "";
  const trimmedName = name.trim();
  const nameTaken = createProjectNameIssue(trimmedName, existingNames) === "Name already exists.";
  const prompt = origin ? signInPromptFor(origin) : null;
  const reason = !credential
    ? !prompt
      ? "Enter a repository URL."
      : prompt.deviceHost
        ? `Sign in to ${prompt.label} first.`
        : `Add a token for ${prompt.label} in Engine Settings → Source Control.`
    : !repositoryUrl
      ? host === "url" ? "Enter a repository URL." : "Choose a repository."
      : !branch.trim()
        ? "Enter a branch."
        : !trimmedName
          ? "Enter a project name."
          : nameTaken
            ? "A project with this name already exists."
            : null;

  const clone = async () => {
    const controller = new AbortController();
    cancel.current = controller;
    received.reset();
    setCloning(true);
    setError(null);
    const release = holdSessionCheck?.();
    const transfer: TransferMonitor = { bytes: (count) => received.add(count) };
    try {
      await onClone({ repositoryUrl, branch: branch.trim(), name: trimmedName }, transfer, controller.signal);
    } catch (failure) {
      // A cancel is not an error.
      if (!(isSyncError(failure) && failure.kind === "cancelled")) setError(redactUrlCredentials(failure instanceof Error ? failure.message : String(failure)));
    } finally {
      release?.();
      cancel.current = null;
      setCloning(false);
    }
  };

  const busy = cloning;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="homepage-theme sm:max-w-lg" data-testid="clone-project-dialog">
        <DialogHeader>
          <DialogTitle>Clone Project</DialogTitle>
        </DialogHeader>
        <FieldGroup className="gap-3">
          {/* A phone puts the account under the hosts, which would cut it to a few letters beside them. */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <ToggleGroup
              aria-label="Host"
              variant="outline"
              size="sm"
              spacing={0}
              className="w-full *:flex-1 sm:w-auto sm:*:flex-none"
              value={[host]}
              disabled={busy}
              onValueChange={(value) => {
                const next = value[0] as CloneHost | undefined;
                if (next) setHost(next);
              }}
            >
              {(Object.keys(API_HOSTS) as ApiHost[]).map((key) => {
                const Icon = API_HOSTS[key].icon;
                return (
                  <ToggleGroupItem key={key} value={key} data-testid={`clone-host-${key}`}>
                    <Icon data-icon="inline-start" aria-hidden="true" />
                    {API_HOSTS[key].label}
                  </ToggleGroupItem>
                );
              })}
              <ToggleGroupItem value="url" data-testid="clone-host-url">
                <URL_HOST_ICON data-icon="inline-start" />
                URL
              </ToggleGroupItem>
            </ToggleGroup>
            {origin ? <HostAccountState origin={origin} credential={credential} data-testid="clone-account" /> : null}
          </div>
          {host === "url" ? (
            <>
              <Field>
                <FieldLabel htmlFor="clone-url">Repository</FieldLabel>
                <Input
                  id="clone-url"
                  value={typedUrl}
                  placeholder="https://"
                  disabled={busy}
                  onChange={(event) => {
                    setTypedUrl(event.target.value);
                    setCredentialsRemoved(stripRepositoryUrlCredentials(event.target.value).removed);
                  }}
                  // Leaving the field shows the address as it is used.
                  onBlur={() => setTypedUrl(typedAddress.url)}
                  data-testid="clone-url"
                />
              </Field>
              {credentialsRemoved ? (
                <FieldDescription role="status" data-testid="clone-url-credentials">
                  {addressSignInNotice(origin)}
                </FieldDescription>
              ) : null}
            </>
          ) : (
            <>
              <SearchInput value={query} onChange={setQuery} placeholder="Search Repositories" aria-label="Search Repositories" data-testid="clone-search" />
              <div role="listbox" aria-label="Repositories" className="flex max-h-56 min-h-16 flex-col overflow-y-auto rounded-md border" data-testid="clone-repositories">
                {repositories.error ? (
                  <Alert variant="destructive" className="border-0">
                    <AlertTitle>Could Not List Repositories</AlertTitle>
                    <AlertDescription>{repositories.error}</AlertDescription>
                  </Alert>
                ) : visible.length === 0 ? (
                  <p className="p-2 text-sm text-muted-foreground">
                    {!credential ? "Sign In to List Repositories." : repositories.loading ? "Loading Repositories…" : "No Repositories"}
                  </p>
                ) : (
                  visible.map((repository) => {
                    const active = selected?.repositoryUrl === repository.repositoryUrl;
                    return (
                      <div
                        key={repository.repositoryUrl}
                        role="option"
                        aria-selected={active}
                        tabIndex={0}
                        className={cn(
                          "flex min-h-[var(--chrome-row,28px)] cursor-default items-center gap-2 px-2 py-1 text-sm outline-none hover:bg-muted focus-visible:bg-muted",
                          active && "bg-accent text-accent-foreground",
                        )}
                        data-testid={`clone-repository-${repository.name}`}
                        onClick={() => { if (!busy) setSelected(repository); }}
                        onKeyDown={(event) => {
                          if (!busy && (event.key === "Enter" || event.key === " ")) {
                            event.preventDefault();
                            setSelected(repository);
                          }
                        }}
                      >
                        <FolderGit2Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate">{repository.name}</span>
                          {repository.updatedAt ? (
                            <span className="truncate text-xs text-muted-foreground">
                              Updated {agoLabel(Date.parse(repository.updatedAt), Date.now())}
                            </span>
                          ) : null}
                        </div>
                        <Badge variant="outline">{repository.private ? "Private" : "Public"}</Badge>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="clone-branch">Branch</FieldLabel>
              {branches && host !== "url" ? (
                <Select value={branch} onValueChange={(value) => { if (value) setBranch(String(value)); }} disabled={busy}>
                  <SelectTrigger id="clone-branch" className="w-full" data-testid="clone-branch">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {[...new Set([branch, ...branches])].map((entry) => (
                        <SelectItem key={entry} value={entry}>{entry}</SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                <Input id="clone-branch" value={branch} disabled={busy} onChange={(event) => setBranch(event.target.value)} data-testid="clone-branch" />
              )}
            </Field>
            <Field data-invalid={nameTaken || undefined}>
              <FieldLabel htmlFor="clone-name">Project Name</FieldLabel>
              <Input
                id="clone-name"
                value={name}
                disabled={busy}
                aria-invalid={nameTaken || undefined}
                onChange={(event) => {
                  setNameEdited(true);
                  setName(event.target.value);
                }}
                data-testid="clone-name"
              />
            </Field>
          </div>
          {cloning ? <CloneProgress received={received} /> : null}
          {error ? (
            <Alert variant="destructive" data-testid="clone-error">
              <AlertTitle>Could Not Clone</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </FieldGroup>
        <DialogFooter className="items-center">
          {reason && !busy ? (
            <DialogReason data-testid="clone-reason">{reason}</DialogReason>
          ) : null}
          {busy ? (
            <Button variant="outline" data-testid="clone-cancel" onClick={() => cancel.current?.abort()}>Cancel</Button>
          ) : (
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          )}
          <Button data-testid="clone-submit" disabled={busy || reason !== null} onClick={() => void clone()}>
            <DownloadIcon data-icon="inline-start" />
            Clone
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
