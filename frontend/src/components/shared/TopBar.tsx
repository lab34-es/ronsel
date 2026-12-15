import React from 'react';
import { CircleHelp, Globe, Moon, Settings, Sun } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import ContextIndicator from '@/components/shared/ContextIndicator';
import { useTheme } from '@/context/ThemeContext';
import { useAppState } from '@/context/AppStateContext';
import { useActiveLocation, useWorkspace } from '@/workspace/WorkspaceContext';

/** Where the documentation lives. The tool carries no help of its own. */
const DOCS = 'https://ronsel.lab34.es/docs/';

/* The bar over every page. On the left, which folder the app is working in
   and its git state; on the right, the three controls that belong to the whole
   app rather than to any one page: which environment the flows run against,
   the documentation, and the settings. */
export function TopBar() {
  const { theme, setMode } = useTheme();
  const { openTab } = useWorkspace();
  const location = useActiveLocation();
  const { environments, environment, setEnvironment } = useAppState();

  const onSettings = location.pathname.startsWith('/settings');

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3 sm:px-4">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-2 h-4" />
      <ContextIndicator />

      {/* ml-auto is what pushes the group to the right edge of the bar */}
      <div className="ml-auto flex items-center gap-1 text-muted-foreground">
        <Select value={environment || undefined} onValueChange={setEnvironment}>
          <SelectTrigger size="sm" className="text-foreground mr-1 w-auto max-w-36 gap-2 [&_[data-slot=select-value]]:truncate" aria-label="Environment">
            <Globe className="size-3.5" />
            <SelectValue placeholder="Select environment" />
          </SelectTrigger>
          <SelectContent align="end">
            {environments.map((env) => (
              <SelectItem key={env} value={env}>{env}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button size="icon-sm" variant="ghost"
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label="Switch color theme"
          onClick={() => setMode(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
        </Button>
        {/* The documentation is a website, not a screen of the app: this
            opens it in the browser rather than in a workspace tab. */}
        <Button variant="ghost" size="icon-sm" asChild>
          <a
            href={DOCS}
            target="_blank"
            rel="noreferrer"
            title="How flows, steps and applications work (opens ronsel.lab34.es)"
          >
            <CircleHelp /><span className="sr-only">Help</span>
          </a>
        </Button>

        <Button
          variant={onSettings ? 'secondary' : 'ghost'}
          size="icon-sm"
          onClick={() => openTab('/settings')}
          title="AI and UI settings"
        >
          <Settings /><span className="sr-only">Settings</span>
        </Button>
      </div>
    </header>
  );
}

export default TopBar;
