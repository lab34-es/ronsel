import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { flowsApi } from '@/services/api';
import { newFlowTemplate } from '@/lib/templates';
import { folderUrl } from '@/lib/flows';
import { useAppState } from '@/context/AppStateContext';
import { useWorkspace } from '@/workspace/WorkspaceContext';
import { parseRoute } from '@/workspace/routes';

const joinPath = (parent, name) => (parent ? `${parent}/${name}` : name);

const parentOf = (relativePath) =>
  (relativePath.includes('/') ? relativePath.slice(0, relativePath.lastIndexOf('/')) : '');

const baseNameOf = (relativePath) => relativePath.split('/').pop();

const FLOW_EXTENSION = /\.(md|markdown)$/i;

/**
 * Dialogs for the sidebar file actions: new flow, new folder, rename and
 * delete. `action` is
 * { type: 'new-flow' | 'new-folder' | 'rename' | 'delete', parentPath?, targetPath?, isFolder? }.
 */
export function FlowDialogs({ action, onClose }) {
  const { openTab, retargetTabs, closeTabs } = useWorkspace();
  const { refreshTree } = useAppState();
  const [name, setName] = useState('');
  const [error, setError] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Renaming starts from the current name, so only the part being changed
    // has to be typed
    setName(action?.type === 'rename' ? baseNameOf(action.targetPath) : '');
    setError(null);
    setBusy(false);
  }, [action]);

  if (!action) { return null; }

  const close = () => {
    if (!busy) { onClose(); }
  };

  const openFlow = (path) => {
    onClose();
    openTab(`/flows/view?path=${encodeURIComponent(path)}`);
  };

  const handleCreateFlow = async () => {
    const trimmed = name.trim();
    if (!trimmed) { return; }

    const hasExtension = /\.(md|markdown)$/i.test(trimmed);
    const fileName = hasExtension ? trimmed : `${trimmed}.md`;
    const title = fileName.replace(/\.(md|markdown)$/i, '');
    const relativePath = joinPath(action.parentPath, fileName);

    setBusy(true);
    setError(null);
    try {
      const response = await flowsApi.saveFile(relativePath, newFlowTemplate(title));
      await refreshTree();

      openFlow(response.data.path);
    } catch (ex) {
      setError(ex.response?.data?.error || ex.message);
      setBusy(false);
    }
  };

  const handleCreateFolder = async () => {
    const trimmed = name.trim();
    if (!trimmed) { return; }

    setBusy(true);
    setError(null);
    try {
      await flowsApi.createFolder(joinPath(action.parentPath, trimmed));
      await refreshTree();
      onClose();
    } catch (ex) {
      setError(ex.response?.data?.error || ex.message);
      setBusy(false);
    }
  };

  const handleRename = async () => {
    const trimmed = name.trim();
    if (!trimmed) { return; }

    const from = action.targetPath;
    // Flows keep their extension unless the new name states another one
    const fileName = action.isFolder || FLOW_EXTENSION.test(trimmed)
      ? trimmed
      : `${trimmed}${(from.match(FLOW_EXTENSION) || ['.md'])[0]}`;
    const to = joinPath(parentOf(from), fileName);

    if (to === from) {
      onClose();
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const response = await flowsApi.rename(from, to);
      await refreshTree();
      onClose();

      // Follow the rename in every tab showing the flow (or a flow inside
      // the renamed folder, or the folder's own table), so no tab is left
      // pointing at a path that no longer exists
      retargetTabs((route) => {
        const { pathname, searchParams } = parseRoute(route);

        if (pathname === '/flows/view') {
          const openPath = searchParams.get('path') || '';
          if (!action.isFolder && openPath.endsWith(`/${from}`)) {
            return `/flows/view?path=${encodeURIComponent(response.data.path)}`;
          }
          if (action.isFolder && openPath.includes(`/${from}/`)) {
            return `/flows/view?path=${encodeURIComponent(openPath.replace(`/${from}/`, `/${to}/`))}`;
          }
        }

        if (pathname === '/flows/folder' && action.isFolder) {
          const rel = searchParams.get('path') || '';
          if (rel === from || rel.startsWith(`${from}/`)) {
            return folderUrl(`${to}${rel.slice(from.length)}`);
          }
        }

        return null;
      });
    } catch (ex) {
      setError(ex.response?.data?.error || ex.message);
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setError(null);
    try {
      await flowsApi.remove(action.targetPath);
      await refreshTree();
      onClose();

      // Any tab showing the deleted flow — or anything from inside a
      // deleted folder — closes with it
      closeTabs((route) => {
        const { pathname, searchParams } = parseRoute(route);
        const suffix = `/${action.targetPath}`;

        if (pathname === '/flows/view') {
          const openPath = searchParams.get('path') || '';
          return openPath.endsWith(suffix) || openPath.includes(`${suffix}/`);
        }

        if (pathname === '/flows/folder' && action.isFolder) {
          const rel = searchParams.get('path') || '';
          return rel === action.targetPath || rel.startsWith(`${action.targetPath}/`);
        }

        return false;
      });
    } catch (ex) {
      setError(ex.response?.data?.error || ex.message);
      setBusy(false);
    }
  };

  const inFolder = action.parentPath ? ` in “${action.parentPath}”` : '';

  return (
    <>
      {/* New flow */}
      <Dialog
        open={action.type === 'new-flow'}
        onOpenChange={(open) => !open && close()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New flow</DialogTitle>
            <DialogDescription>
              Create a new Markdown flow{inFolder}. Steps are ```step code blocks.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="flow-name">File name</Label>
              <Input
                id="flow-name"
                placeholder="my-flow.md"
                value={name}
                autoFocus
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && handleCreateFlow()}
              />
            </div>

            {error && <p className="text-destructive text-sm">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button onClick={handleCreateFlow} disabled={busy || !name.trim()}>
              {busy && <Loader2 className="animate-spin" />}
              Create flow
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New folder */}
      <Dialog open={action.type === 'new-folder'} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New folder</DialogTitle>
            <DialogDescription>Create a folder{inFolder} to organize your flows.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="folder-name">Folder name</Label>
            <Input
              id="folder-name"
              placeholder="my-team"
              value={name}
              autoFocus
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && handleCreateFolder()}
            />
            {error && <p className="text-destructive text-sm">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button onClick={handleCreateFolder} disabled={busy || !name.trim()}>Create folder</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename */}
      <Dialog open={action.type === 'rename'} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename {action.isFolder ? 'folder' : 'flow'}</DialogTitle>
            <DialogDescription>
              “{action.targetPath}” will be renamed
              {action.isFolder ? ', together with everything inside it' : ''}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="rename-name">New name</Label>
            <Input
              id="rename-name"
              value={name}
              autoFocus
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && handleRename()}
            />
            {error && <p className="text-destructive text-sm">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button onClick={handleRename} disabled={busy || !name.trim()}>
              {busy && <Loader2 className="animate-spin" />}
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={action.type === 'delete'} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {action.isFolder ? 'folder' : 'flow'}</DialogTitle>
            <DialogDescription>
              “{action.targetPath}” will be permanently deleted
              {action.isFolder ? ', including everything inside it' : ''}. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={busy}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default FlowDialogs;
