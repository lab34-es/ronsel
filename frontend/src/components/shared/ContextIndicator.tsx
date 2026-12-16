import React from 'react';
import { FolderOpen } from 'lucide-react';

import { useAppState } from '@/context/AppStateContext';

/**
 * Which folder the app is working in.
 *
 * Everything the app reads and writes lives under this one directory, so it
 * belongs on screen at all times rather than behind a settings page. What git
 * makes of the folder -- its branch, what changed in it -- is the sidebar's
 * git view (see GitPanel), not this bar's.
 */
export function ContextIndicator() {
  const { contextInfo } = useAppState();

  const title = contextInfo?.path
    ? `Context directory: ${contextInfo.path}${contextInfo.custom ? ' (--context)' : ''}`
    : 'Context directory';

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <FolderOpen className="text-muted-foreground size-4 shrink-0" />
      <span className="max-w-60 truncate text-[13px] font-semibold" title={title}>
        {contextInfo?.path?.split(/[\\/]/).filter(Boolean).pop() || contextInfo?.path || 'ronsel'}
      </span>
    </div>
  );
}

export default ContextIndicator;
