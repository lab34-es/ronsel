import React, { useRef, useState } from 'react';
import {
  AppWindow,
  Bot,
  FilePlus2,
  Files,
  FolderPlus,
  FolderTree,
  GitBranch,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
} from '@/components/ui/sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import FlowTree from '@/components/app-sidebar/FlowTree';
import FlowDialogs from '@/components/app-sidebar/FlowDialogs';
import ApplicationDialogs from '@/components/app-sidebar/ApplicationDialogs';
import AgentsPanel from './AgentsPanel';
import FilesPanel from '@/components/app-sidebar/FilesPanel';
import GitPanel from '@/components/app-sidebar/GitPanel';
import Brand from '@/components/shared/Brand';
import StatusDot from '@/components/shared/StatusDot';
import { useAppState } from '@/context/AppStateContext';
import { flowsApi } from '@/services/api';
import { folderUrl } from '@/lib/flows';
import { dotStatus, runLabel, runScore, testRunUrl } from '@/lib/testRuns';
import { useActiveLocation, useWorkspace } from '@/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

// The sidebar starts with the freshest runs and brings this many more each
// time it is asked to; the Test runs page has them all at once
const SIDEBAR_RUNS = 10;

// The sidebar has four views, and the buttons at its foot switch between
// them: 'standard' is what the context means -- flows, test runs,
// applications --, 'explorer' is the Files view, the context as the folder it
// is, 'git' shows changes and 'agents' opens the local chats. Which one is showing is per person,
// per machine, so it is remembered in the browser.
//
// The Files view is not stored as 'files': that is what the standard view
// was called when there were two, and a browser that remembers it means that
// one. Anything not recognised is the standard view.
type SidebarView = 'standard' | 'explorer' | 'git' | 'agents';
const VIEW_STORAGE_KEY = 'ronsel:sidebar-view';
const storedView = (): SidebarView => {
  const stored = localStorage.getItem(VIEW_STORAGE_KEY);
  return stored === 'agents' || stored === 'git' || stored === 'explorer' ? stored : 'standard';
};

/** One of the buttons at the foot of the sidebar; pressed while its view shows. */
function ViewButton({ pressed, className, ...props }: React.ComponentProps<'button'> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        'text-sidebar-foreground/70 ring-sidebar-ring relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md outline-hidden focus-visible:ring-2 [&>svg]:size-4',
        'hover:bg-secondary hover:text-foreground',
        'aria-pressed:bg-sidebar-accent aria-pressed:text-sidebar-accent-foreground',
        className
      )}
      {...props}
    />
  );
}

export function AppSidebar() {
  const { openTab } = useWorkspace();
  const location = useActiveLocation();
  const { tree, treeLoading, refreshTree, applications, applicationsLoading, testRuns, contextInfo } = useAppState();

  const [view, setView] = useState(storedView);
  const showView = (next: SidebarView) => {
    setView(next);
    localStorage.setItem(VIEW_STORAGE_KEY, next);
  };

  const git = contextInfo?.git;
  const changes = (git?.changes || []).filter(change => change.contextPath).length;

  const [shownRuns, setShownRuns] = useState(SIDEBAR_RUNS);
  const [action, setAction] = useState<any>(null);
  const [applicationAction, setApplicationAction] = useState<any>(null);
  const uploadInputRef = useRef<any>(null);
  const uploadTargetRef = useRef('');

  const handleAction = (nextAction) => {
    if (nextAction.type === 'upload') {
      uploadTargetRef.current = nextAction.parentPath || '';
      uploadInputRef.current?.click();
      return;
    }
    setAction(nextAction);
  };

  const handleUploadFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) { return; }

    const parent = uploadTargetRef.current;
    const relativePath = parent ? `${parent}/${file.name}` : file.name;
    const content = await file.text();

    try {
      await flowsApi.saveFile(relativePath, content);
      await refreshTree();
    } catch (ex) {
      if (ex.response?.status === 409) {
        const replace = window.confirm(`“${relativePath}” already exists. Replace it?`);
        if (!replace) { return; }
        try {
          await flowsApi.saveFile(relativePath, content, true);
          await refreshTree();
        } catch (retryEx) {
          window.alert(retryEx.response?.data?.error || retryEx.message);
        }
        return;
      }
      window.alert(ex.response?.data?.error || ex.message);
    }
  };

  return (
    <Sidebar>
      <SidebarHeader className="gap-2 px-3 pb-1 pt-3">
        <button type="button" className="flex items-center justify-between gap-2 px-1 py-1"
          onClick={() => openTab('/')} title="Open home" aria-label="Ronsel home">
          <Brand />
          <span className="text-muted-foreground text-xs tabular-nums">v{__APP_VERSION__}</span>
        </button>
      </SidebarHeader>

      {/* Every view stays mounted and the ones not showing are only hidden:
          the folders someone opened in a tree, and the commit message they
          were writing, are still there when they come back. */}
      <SidebarContent className={cn(view !== 'standard' && 'hidden')}>
        {/* ------------------------------ Flows ------------------------------ */}
        <SidebarGroup>
          {/* The label opens the whole flows directory as a table, the same
              way a folder row opens its own subtree */}
          <SidebarGroupLabel
            asChild
            className="hover:text-sidebar-accent-foreground cursor-pointer"
          >
            <button type="button" onClick={() => openTab(folderUrl(''))} title="Open all flows as a table">
              Flows
            </button>
          </SidebarGroupLabel>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarGroupAction title="Add flow, folder or upload">
                <Plus /> <span className="sr-only">Add</span>
              </SidebarGroupAction>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start">
              <DropdownMenuItem onClick={() => handleAction({ type: 'new-flow', parentPath: '' })}>
                <FilePlus2 /> New flow
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAction({ type: 'new-folder', parentPath: '' })}>
                <FolderPlus /> New folder
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAction({ type: 'upload', parentPath: '' })}>
                <Upload /> Upload file
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => refreshTree()}>
                <RefreshCw /> Refresh
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <SidebarGroupContent>
            {treeLoading ? (
              <div className="space-y-1 px-2">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-4/5" />
                <Skeleton className="h-6 w-3/5" />
              </div>
            ) : (
              <FlowTree tree={tree} onAction={handleAction} />
            )}
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        {/* ---------------------------- Test runs ---------------------------- */}
        <SidebarGroup>
          {/* The label opens the full run history */}
          <SidebarGroupLabel
            asChild
            className="hover:text-sidebar-accent-foreground cursor-pointer"
          >
            <button type="button" onClick={() => openTab('/test-runs')} title="Open all test runs">
              Test runs
            </button>
          </SidebarGroupLabel>
          <SidebarGroupContent>
            {testRuns.length === 0 ? (
              <div className="text-muted-foreground px-2 py-1.5 text-xs">
                No runs yet. Run a flow — or “Run all” on a folder — and it
                will be recorded here.
              </div>
            ) : (
              <SidebarMenu>
                {testRuns.slice(0, shownRuns).map((run) => (
                  <SidebarMenuItem key={run.id}>
                    <SidebarMenuButton
                      isActive={location.pathname.startsWith(testRunUrl(run.id))}
                      onClick={() => openTab(testRunUrl(run.id))}
                      title={`${runLabel(run)} · ${run.environment}${run.view ? ` · ${run.view}` : ''}`}
                      className="pr-9"
                    >
                      <StatusDot status={dotStatus(run.status)} />
                      <span className="shrink-0 whitespace-nowrap">{runLabel(run)}</span>
                      {/* The environment the run went against, as its folder name carries it */}
                      {run.environment && (
                        <span className="text-muted-foreground font-mono text-xs">
                          {run.environment}
                        </span>
                      )}
                    </SidebarMenuButton>
                    <SidebarMenuBadge>{runScore(run)}</SidebarMenuBadge>
                  </SidebarMenuItem>
                ))}
                {/* Each click brings the next ten, for as long as there are any */}
                {testRuns.length > shownRuns && (
                  <SidebarMenuItem>
                    <SidebarMenuButton size="sm" className="text-muted-foreground"
                      onClick={() => setShownRuns(shownRuns + SIDEBAR_RUNS)}>
                      Show more runs
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            )}
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        {/* --------------------------- Applications -------------------------- */}
        <SidebarGroup>
          <SidebarGroupLabel>Applications</SidebarGroupLabel>
          <SidebarGroupAction
            title="New application"
            onClick={() => setApplicationAction({ type: 'new-application' })}
          >
            <Plus /> <span className="sr-only">New application</span>
          </SidebarGroupAction>
          <SidebarGroupContent>
            {applicationsLoading ? (
              <div className="space-y-1 px-2">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-2/3" />
              </div>
            ) : (
              <SidebarMenu>
                {applications.length === 0 && (
                  <div className="text-muted-foreground px-2 py-1.5 text-xs">
                    No applications yet.{' '}
                    <button
                      type="button"
                      className="underline underline-offset-2"
                      onClick={() => setApplicationAction({ type: 'new-application' })}
                    >
                      Create one
                    </button>{' '}
                    to get started.
                  </div>
                )}
                {applications.map((app) => {
                  return (
                  <SidebarMenuItem key={app.slug}>
                    <SidebarMenuButton
                      isActive={location.pathname === `/applications/${app.slug}`}
                      onClick={() => openTab(`/applications/${app.slug}`)}
                      title={app.description || app.name}
                    >
                      <AppWindow className="text-muted-foreground" />
                      <span>{app.name}</span>
                    </SidebarMenuButton>

                    {/* The badge and the actions button share the same corner:
                        hide the count while the row is being acted on */}
                    <SidebarMenuBadge className="group-hover/menu-item:hidden group-focus-within/menu-item:hidden group-has-data-[state=open]/menu-item:hidden">
                      {app.methods?.length || 0}
                    </SidebarMenuBadge>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <SidebarMenuAction showOnHover aria-label={`Actions for application ${app.name}`}>
                          <MoreHorizontal />
                        </SidebarMenuAction>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent side="right" align="start">
                        <DropdownMenuItem
                          onClick={() => setApplicationAction({ type: 'rename-application', slug: app.slug })}
                        >
                          <Pencil /> Rename application
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            )}
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <FilesPanel active={view === 'explorer'} />

      <AgentsPanel active={view === 'agents'} />

      <GitPanel active={view === 'git'} />

      {/* ------------------------- View switcher ------------------------- */}
      <SidebarFooter className="border-sidebar-border flex-row items-center gap-1 border-t px-3.5 py-1.5">
        <ViewButton
          pressed={view === 'standard'}
          onClick={() => showView('standard')}
          title="Flows, test runs and applications"
        >
          <FolderTree /><span className="sr-only">Flows, test runs and applications</span>
        </ViewButton>
        <ViewButton
          pressed={view === 'explorer'}
          onClick={() => showView('explorer')}
          title="Files: every file of the context directory"
        >
          <Files /><span className="sr-only">Files</span>
        </ViewButton>
        <ViewButton
          pressed={view === 'git'}
          onClick={() => showView('git')}
          title={git
            ? `Git: ${changes} change${changes === 1 ? '' : 's'} on ${git.branch}`
            : 'Git: this folder is not a git repository'}
        >
          <GitBranch /><span className="sr-only">Git</span>
          {/* A dot rather than a count: the exact number is one click away,
              at the top of the view this opens */}
          {changes > 0 && (
            <span className="bg-warning absolute top-0.5 right-0.5 size-1.5 rounded-full" />
          )}
        </ViewButton>
        <ViewButton pressed={view === 'agents'} onClick={() => showView('agents')} title="AI agents">
          <Bot /><span className="sr-only">AI agents</span>
        </ViewButton>
      </SidebarFooter>

      <SidebarRail />

      {/* Hidden input backing the "Upload file" actions */}
      <input
        ref={uploadInputRef}
        type="file"
        accept=".md,.markdown"
        className="hidden"
        onChange={handleUploadFile}
      />

      <FlowDialogs action={action} onClose={() => setAction(null)} />
      <ApplicationDialogs
        action={applicationAction}
        onClose={() => setApplicationAction(null)}
      />
    </Sidebar>
  );
}

export default AppSidebar;
