import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, UnauthorizedError, type Item, type ItemType, type Project, type Var } from "./lib/api";
import { DESKTOP, PHONE, useMediaQuery, WIDE } from "./lib/useMediaQuery";
import { BottomNav } from "./features/BottomNav";
import { ActivityPage, ProjectHeartbeat } from "./features/ActivityPage";
import { BranchSwitch, BranchVarsView } from "./features/BranchView";
import { ImportEnvDialog } from "./features/ImportEnvDialog";
import { ItemDialog, ITEM_LABELS } from "./features/ItemDialog";
import { ItemDetailDialog, ItemsPage } from "./features/ItemsPage";
import { CommandPalette, type Command } from "./features/CommandPalette";
import { ProjectDialog } from "./features/ProjectDialog";
import { ProjectBranches, ProjectOverview, ProjectTabs, type ProjectTab } from "./features/ProjectPages";
import { SettingsPage } from "./features/SettingsPage";
import { ShortcutSheet } from "./features/ShortcutSheet";
import { Sidebar, type View } from "./features/Sidebar";
import { Unlock } from "./features/Unlock";
import { UsageDialog } from "./features/UsageDialog";
import { useCopy } from "./features/useCopy";
import { DetailDialog, DetailPane, EmptyDetail } from "./features/VarDetail";
import { VarDialog } from "./features/VarDialog";
import { applyListState, VaultList, type Filter, type Sort } from "./features/VaultList";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Dialog } from "./ui/Dialog";
import { Icon } from "./ui/Icon";
import { useToast } from "./ui/Toast";

type Status = "booting" | "locked" | "app";
type Modal =
  | { kind: "var"; editing: Var | null }
  | { kind: "import" }
  | { kind: "project"; editing: Project | null }
  | { kind: "deleteProject"; project: Project }
  | { kind: "usage" }
  | { kind: "detail"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "palette" }
  | { kind: "shortcuts" }
  | { kind: "drawer" }
  | { kind: "item"; editing: Item | null; type?: ItemType; projectId?: string | null }
  | { kind: "itemDetail"; id: string }
  | { kind: "deleteItem"; item: Item }
  | null;

const isTyping = (el: Element | null) => !!el && (el.matches("input, textarea, select, [contenteditable]") || el.closest("dialog[open]") !== null);

export function App() {
  const toast = useToast();
  const copy = useCopy();
  const wide = useMediaQuery(WIDE);
  const desktop = useMediaQuery(DESKTOP);
  const phone = useMediaQuery(PHONE);

  const [status, setStatus] = useState<Status>("booting");
  const [vars, setVars] = useState<Var[] | null>(null); // null = loading (skeleton)
  const [projects, setProjects] = useState<Project[]>([]);
  const [items, setItems] = useState<Item[] | null>(null); // null = loading
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "vault", project: null });
  const [tab, setTab] = useState<ProjectTab>("vars");
  // The branch picked on a project's Variables tab; null is the defaults (no -b).
  const [branchId, setBranchId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("changed");
  // Variables are addressed by id: the same key can be in several projects.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Runs an API action: a 401 locks the vault again, any other failure shows an error toast.
  const guard = useCallback(
    async (fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (e) {
        if (e instanceof UnauthorizedError) setStatus("locked");
        else toast((e as Error).message, true);
      }
    },
    [toast],
  );

  const refreshAll = useCallback(async () => {
    try {
      const [v, p, it] = await Promise.all([api.listVars(), api.listProjects(), api.listItems()]);
      setVars(v);
      setProjects(p);
      setItems(it);
      setLoadError(null);
    } catch (e) {
      if (e instanceof UnauthorizedError) return setStatus("locked");
      setLoadError((e as Error).message);
      setVars((v) => v ?? []); // never leave the skeleton up after a failed load
      setItems((it) => it ?? []);
    }
  }, []);

  const enterApp = useCallback(async () => {
    setVars(null);
    setStatus("app");
    await refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    api.whoami().then(enterApp, () => setStatus("locked"));
  }, [enterApp]);

  const project = view.kind === "vault" && view.project ? projects.find((p) => p.name === view.project) ?? null : null;
  const branch = project && branchId ? project.branches.find((b) => b.id === branchId) ?? null : null;
  // The variable list is on screen: "All variables", or a project's Variables tab showing the defaults.
  const listShown = view.kind === "vault" && (!project || (tab === "vars" && !branch));

  // A deleted (or other project's) branch falls back to the defaults.
  useEffect(() => {
    if (branchId && !branch) setBranchId(null);
  }, [branchId, branch]);
  const shown = useMemo(
    () => (vars ? applyListState(vars, view.kind === "vault" ? view.project : null, filter, query, sort) : []),
    [vars, view, filter, query, sort],
  );
  const selected = vars?.find((v) => v.id === selectedId) ?? null;

  // With a detail pane on screen, keep something selected.
  useEffect(() => {
    if (wide && listShown && shown.length && !shown.some((v) => v.id === selectedId)) setSelectedId(shown[0].id);
  }, [wide, listShown, shown, selectedId]);

  const openVar = useCallback(
    (id: string) => {
      setSelectedId(id);
      if (!wide) setModal({ kind: "detail", id });
    },
    [wide],
  );

  // From the palette: make sure the item is visible in the list first.
  const jumpToVar = useCallback(
    (id: string) => {
      setView({ kind: "vault", project: null });
      setTab("vars");
      setQuery("");
      setFilter("all");
      openVar(id);
    },
    [openVar],
  );

  const copyVar = useCallback(
    (id: string) =>
      guard(async () => {
        const v = vars?.find((x) => x.id === id);
        copy(await api.getValue(id), v ? v.key : "value", true);
      }),
    [guard, copy, vars],
  );
  const copyItem = useCallback(
    (id: string) =>
      guard(async () => {
        const it = items?.find((x) => x.id === id);
        copy(await api.getItemValue(id), it ? it.title : "value", true);
      }),
    [guard, copy, items],
  );

  const navigate = useCallback((v: View) => {
    setView(v);
    setTab("vars");
    setBranchId(null);
    setModal(null);
  }, []);

  // From a project's Overview (a service's variable chip): show it in that project's list.
  const openProjectVar = useCallback(
    (key: string) => {
      const v = project ? vars?.find((x) => x.key === key && x.project_id === project.id) : undefined;
      if (!v) return;
      setTab("vars");
      setBranchId(null);
      setQuery("");
      setFilter("all");
      openVar(v.id);
    },
    [openVar, project, vars],
  );

  const newItem = useCallback((type?: ItemType, projectId?: string | null) => setModal({ kind: "item", editing: null, type, projectId }), []);

  const lock = () =>
    guard(async () => {
      await api.logout();
      setVars(null);
      setModal(null);
      setStatus("locked");
    });

  const actions = useMemo<Command[]>(
    () => [
      { id: "new-var", group: "Actions", code: "NEW", label: "New variable", hint: "N", run: () => setModal({ kind: "var", editing: null }) },
      { id: "import-env", group: "Actions", code: "NEW", label: "Import variables from .env", run: () => setModal({ kind: "import" }) },
      { id: "new-proj", group: "Actions", code: "NEW", label: "New project", run: () => setModal({ kind: "project", editing: null }) },
      { id: "new-login", group: "Actions", code: "NEW", label: "New login", run: () => newItem("login") },
      { id: "new-note", group: "Actions", code: "NEW", label: "New secure note", run: () => newItem("note") },
      { id: "new-secret", group: "Actions", code: "NEW", label: "New secret", run: () => newItem("secret") },
      { id: "personal", group: "Actions", code: "GO", label: "Go to personal vault", run: () => navigate({ kind: "items", type: null }) },
      { id: "activity", group: "Actions", code: "GO", label: "Go to Activity (who pulled what)", run: () => navigate({ kind: "activity", project: project?.name ?? null }) },
      ...(project
        ? ([
            { id: "edit-proj", group: "Actions", code: "EDIT", label: `Edit ${project.name}`, run: () => setModal({ kind: "project", editing: project }) },
            { id: "proj-overview", group: "Actions", code: "GO", label: `${project.name} overview`, run: () => setTab("overview") },
            { id: "proj-branches", group: "Actions", code: "GO", label: `${project.name} branches`, run: () => setTab("branches") },
          ] satisfies Command[])
        : []),
      { id: "usage", group: "Actions", code: "GO", label: "Use in your app", run: () => setModal({ kind: "usage" }) },
      { id: "settings", group: "Actions", code: "GO", label: "Go to Settings", run: () => navigate({ kind: "settings" }) },
      { id: "shortcuts", group: "Actions", code: "GO", label: "Keyboard shortcuts", hint: "?", run: () => setModal({ kind: "shortcuts" }) },
    ],
    [navigate, project, newItem],
  );

  // Global keys. ⌘K works everywhere; the rest only when not typing and no dialog is open.
  useEffect(() => {
    if (status !== "app") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setModal((m) => (m?.kind === "palette" ? null : { kind: "palette" }));
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || modal || isTyping(document.activeElement)) return;
      const inVault = listShown;
      const idx = shown.findIndex((v) => v.id === selectedId);
      const move = (d: number) => {
        if (!shown.length) return;
        const next = shown[Math.max(0, Math.min(shown.length - 1, idx === -1 ? 0 : idx + d))];
        setSelectedId(next.id);
      };
      const act: Record<string, () => void> = {
        "/": () => searchRef.current?.focus(),
        j: () => move(1),
        k: () => move(-1),
        c: () => selected && copyVar(selected.id),
        e: () => selected && setModal({ kind: "var", editing: selected }),
        n: () => (view.kind === "items" ? newItem(view.type ?? "login") : setModal({ kind: "var", editing: null })),
        "?": () => setModal({ kind: "shortcuts" }),
        Enter: () => {
          if (!selected || (document.activeElement && document.activeElement.matches("button, a"))) return;
          if (wide) document.querySelector<HTMLButtonElement>(".detail-pane .secret-btn")?.focus();
          else openVar(selected.id);
        },
      };
      const fn = act[e.key];
      if (!fn || (!inVault && e.key !== "?" && e.key !== "n")) return;
      e.preventDefault();
      fn();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [status, modal, listShown, shown, selectedId, selected, wide, copyVar, openVar, view, newItem]);

  const closeModal = useCallback(() => setModal(null), []);

  if (status === "booting") return null;
  if (status === "locked") return <Unlock onUnlocked={enterApp} />;

  const projectTabs = project ? <ProjectTabs project={project} tab={tab} onTab={setTab} /> : undefined;

  const sidebar = (
    <Sidebar
      view={view}
      total={vars?.length ?? 0}
      projects={projects}
      items={items ?? []}
      onNewItem={() => newItem(view.kind === "items" ? view.type ?? "login" : "login")}
      onNavigate={navigate}
      onPalette={() => setModal({ kind: "palette" })}
      onNewProject={() => setModal({ kind: "project", editing: null })}
      onUsage={() => setModal({ kind: "usage" })}
      onLogout={lock}
    />
  );

  const detailProps = (v: Var) => ({
    v,
    fetchValue: () => api.getValue(v.id),
    onCopy: (value: string) => copy(value, v.key, true),
    onEdit: () => setModal({ kind: "var", editing: v }),
    onDelete: () => setModal({ kind: "delete", id: v.id }),
    sources: projects
      .filter((p) => p.id === v.project_id)
      .flatMap((p) => p.services.filter((sv) => sv.var_keys.includes(v.key)).map((service) => ({ project: p.name, service }))),
    onRestored: refreshAll,
    onUnauthorized: () => setStatus("locked"),
  });

  const branchSwitch = project ? <BranchSwitch project={project} branchId={branch?.id ?? null} onChange={setBranchId} /> : undefined;
  const detailItem = modal?.kind === "itemDetail" ? items?.find((it) => it.id === modal.id) : undefined;

  const detailVar = modal?.kind === "detail" ? vars?.find((v) => v.id === modal.id) : undefined;
  const deletingVar = modal?.kind === "delete" ? vars?.find((v) => v.id === modal.id) : undefined;

  return (
    <div className={"shell" + (wide && listShown ? " with-detail" : "")}>
      {desktop ? (
        sidebar
      ) : (
        <header className="topbar">
          {!phone && (
            <button type="button" className="btn btn-secondary btn-icon btn-lg" aria-label="Open navigation" onClick={() => setModal({ kind: "drawer" })}>
              <Icon name="menu" size={18} />
            </button>
          )}
          <div className="brand grow">
            <span className="brand-mark" aria-hidden="true">&gt;</span>
            env-vault
            <span className="caret" aria-hidden="true" />
          </div>
          <button type="button" className="btn btn-secondary btn-icon btn-lg" aria-label="Search or jump to" onClick={() => setModal({ kind: "palette" })}>
            <Icon name="search" size={18} />
          </button>
        </header>
      )}

      <main className="main">
        {view.kind === "settings" ? (
          <SettingsPage />
        ) : view.kind === "activity" ? (
          <ActivityPage
            key={view.project ?? ""}
            projects={projects}
            initialProject={view.project}
            onOpenProject={(name) => {
              navigate({ kind: "vault", project: name });
              setTab("overview");
            }}
            onUnauthorized={() => setStatus("locked")}
          />
        ) : view.kind === "items" ? (
          <ItemsPage
            items={items}
            loadError={loadError}
            onRetry={() => guard(refreshAll)}
            type={view.type}
            onType={(type) => setView({ kind: "items", type })}
            onNew={(type) => newItem(type)}
            onOpen={(id) => setModal({ kind: "itemDetail", id })}
            onCopy={copyItem}
          />
        ) : project && tab === "overview" ? (
          <ProjectOverview
            project={project}
            tabs={projectTabs}
            guard={guard}
            items={(items ?? []).filter((it) => it.project_id === project.id)}
            onEdit={() => setModal({ kind: "project", editing: project })}
            onDelete={() => setModal({ kind: "deleteProject", project })}
            onChanged={refreshAll}
            onNewVar={() => setModal({ kind: "var", editing: null })}
            onImport={() => setModal({ kind: "import" })}
            onOpenVar={openProjectVar}
            onOpenItem={(id) => setModal({ kind: "itemDetail", id })}
            onNewItem={() => newItem("login", project.id)}
            onTab={setTab}
            onUsage={() => setModal({ kind: "usage" })}
            heartbeat={
              <ProjectHeartbeat
                key={project.id}
                project={project}
                onOpenActivity={() => navigate({ kind: "activity", project: project.name })}
                onUnauthorized={() => setStatus("locked")}
              />
            }
          />
        ) : project && tab === "vars" && branch ? (
          <BranchVarsView
            project={project}
            branchId={branch.id}
            vars={(vars ?? []).filter((v) => v.project_id === project.id)}
            tabs={projectTabs}
            branchSwitch={branchSwitch}
            guard={guard}
            onChanged={refreshAll}
            onEditDefault={(key) => {
              const v = vars?.find((x) => x.key === key && x.project_id === project.id);
              if (v) setModal({ kind: "var", editing: v });
            }}
          />
        ) : project && tab === "branches" ? (
          <ProjectBranches project={project} tabs={projectTabs} guard={guard} onChanged={refreshAll} />
        ) : (
          <VaultList
            vars={vars}
            shown={shown}
            loadError={loadError}
            onRetry={() => guard(refreshAll)}
            project={project}
            query={query}
            onQuery={setQuery}
            filter={filter}
            onFilter={setFilter}
            sort={sort}
            onSort={setSort}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onOpen={openVar}
            onCopy={copyVar}
            onNew={() => setModal({ kind: "var", editing: null })}
            onImport={() => setModal({ kind: "import" })}
            onNewProject={() => setModal({ kind: "project", editing: null })}
            searchRef={searchRef}
            tabs={projectTabs}
            toolbarExtra={branchSwitch}
          />
        )}
      </main>

      {wide && listShown && (selected ? <DetailPane {...detailProps(selected)} /> : <EmptyDetail />)}

      {phone && (
        <BottomNav
          view={view}
          onVault={() => navigate({ kind: "vault", project: null })}
          onProjects={() => setModal({ kind: "drawer" })}
          onNew={() => setModal({ kind: "var", editing: null })}
          onUsage={() => setModal({ kind: "usage" })}
          onSettings={() => navigate({ kind: "settings" })}
        />
      )}

      {modal?.kind === "drawer" && (
        <Dialog title="Navigation" bare variant="drawer" onClose={closeModal}>
          {sidebar}
        </Dialog>
      )}
      {detailVar && <DetailDialog {...detailProps(detailVar)} onClose={closeModal} />}
      {modal?.kind === "var" && (
        <VarDialog
          editing={modal.editing}
          vars={vars ?? []}
          projects={projects}
          defaultProject={view.kind === "vault" ? view.project : null}
          onClose={closeModal}
          onSaved={async (id) => {
            await refreshAll();
            setSelectedId(id);
          }}
        />
      )}
      {modal?.kind === "import" && (
        <ImportEnvDialog
          projects={projects}
          defaultProject={project?.name ?? null}
          onClose={closeModal}
          onImported={refreshAll}
        />
      )}
      {modal?.kind === "project" && (
        <ProjectDialog
          editing={modal.editing}
          onClose={closeModal}
          onSaved={async (name) => {
            await refreshAll();
            setView({ kind: "vault", project: name });
            if (!modal.editing) setTab("vars");
          }}
        />
      )}
      {modal?.kind === "deleteProject" && (
        <ConfirmDialog
          title={<>Delete <span className="mono break">{modal.project.name}</span>?</>}
          confirmLabel="Delete project"
          onClose={closeModal}
          onConfirm={() =>
            guard(async () => {
              await api.deleteProject(modal.project.id);
              toast(`Deleted ${modal.project.name}`);
              navigate({ kind: "vault", project: null });
              await refreshAll();
            })
          }
        >
          Its {modal.project.services.length} services and {modal.project.branches.length} branches (with their values) are deleted, and{" "}
          <span className="mono">envvault run {modal.project.name}</span> stops working. Its {modal.project.keys.length} variables are deleted
          too (other projects’ variables with the same names aren’t touched). This can’t be undone.
        </ConfirmDialog>
      )}
      {modal?.kind === "usage" && <UsageDialog projects={projects} initialProject={project?.name} onClose={closeModal} />}
      {modal?.kind === "delete" && deletingVar && (
        <ConfirmDialog
          title={<>Delete <span className="mono break">{deletingVar.key}</span>?</>}
          confirmLabel="Delete variable"
          onClose={closeModal}
          onConfirm={() =>
            guard(async () => {
              await api.deleteVar(deletingVar.id);
              setModal(null);
              toast(`Deleted ${deletingVar.key}`);
              if (selectedId === deletingVar.id) setSelectedId(null);
              await refreshAll();
            })
          }
        >
          {deletingVar.project ? (
            <>It’s removed from <strong>{deletingVar.project}</strong>, so its next run won’t get it. Other projects keep their own {deletingVar.key}. This can’t be undone yet.</>
          ) : (
            <>This can’t be undone yet.</>
          )}
        </ConfirmDialog>
      )}
      {modal?.kind === "palette" && (
        <CommandPalette
          vars={vars ?? []}
          projects={projects}
          items={items ?? []}
          actions={actions}
          onOpenVar={jumpToVar}
          onOpenProject={(name) => navigate({ kind: "vault", project: name })}
          onCopyVar={copyVar}
          onOpenItem={(id) => setModal({ kind: "itemDetail", id })}
          onCopyItem={copyItem}
          onClose={closeModal}
        />
      )}
      {modal?.kind === "item" && (
        <ItemDialog
          editing={modal.editing}
          initialType={modal.type}
          initialProjectId={modal.projectId}
          projects={projects}
          onClose={closeModal}
          onSaved={async (id) => {
            await refreshAll();
            setModal({ kind: "itemDetail", id });
          }}
        />
      )}
      {detailItem && (
        <ItemDetailDialog
          item={detailItem}
          onClose={closeModal}
          onEdit={() => setModal({ kind: "item", editing: detailItem })}
          onDelete={() => setModal({ kind: "deleteItem", item: detailItem })}
          onOpenProject={(name) => {
            navigate({ kind: "vault", project: name });
            setTab("overview");
          }}
          onRestored={refreshAll}
          onUnauthorized={() => setStatus("locked")}
        />
      )}
      {modal?.kind === "deleteItem" && (
        <ConfirmDialog
          title={<>Delete {modal.item.title}?</>}
          confirmLabel={`Delete ${ITEM_LABELS[modal.item.type].one.toLowerCase()}`}
          onClose={closeModal}
          onConfirm={() =>
            guard(async () => {
              await api.deleteItem(modal.item.id);
              setModal(null);
              toast(`Deleted ${modal.item.title}`);
              await refreshAll();
            })
          }
        >
          Its {ITEM_LABELS[modal.item.type].value.toLowerCase()} and its history are deleted. This can’t be undone.
        </ConfirmDialog>
      )}
      {modal?.kind === "shortcuts" && <ShortcutSheet onClose={closeModal} />}
    </div>
  );
}
