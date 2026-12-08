import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Film, ImageIcon, ImageOff } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatBytes, testRunAttachmentUrl } from '@/lib/testRuns';

/**
 * What a browser step left to be looked at: its screenshots and recordings.
 *
 * Each entry is a file in the folder of the test run, and arrives with the
 * step itself -- the event that says a step moved on carries the whole step,
 * its attachments included. So a picture shows here the moment it is written,
 * while the browser is still at work, and reads back exactly the same from a
 * run recorded last week.
 *
 * Pictures -- a gif is one -- are thumbnails that open at their real size;
 * a video plays where it is.
 *
 * @param {Object} props
 * @param {Array} props.attachments - `{ name, path, kind, contentType, size }`
 * @param {string} [props.runId] - The run the files belong to. Without it
 *   they cannot be fetched, and only their names are shown.
 */
export function StepAttachments({ attachments, runId = null }: { attachments?: any[]; runId?: string | null }) {
  const entries = (attachments || []).filter((entry) => entry && entry.path);

  // Which picture is open at its real size, by path: the list grows while the
  // step runs, and a position would point at another picture
  const [openPath, setOpenPath] = useState<string | null>(null);
  // Files that were announced and could not be fetched
  const [broken, setBroken] = useState<Record<string, boolean>>({});

  const images = entries.filter((entry) => entry.kind === 'image');
  const videos = entries.filter((entry) => entry.kind !== 'image');
  const openIndex = images.findIndex((entry) => entry.path === openPath);
  const open = openIndex >= 0 ? images[openIndex] : null;

  // A step that is tried again throws its pictures away: the one that was
  // open is gone, and so is the reason to keep the dialog
  useEffect(() => {
    if (openPath && openIndex < 0) { setOpenPath(null); }
  }, [openPath, openIndex]);

  if (!entries.length) { return null; }

  const urlOf = (entry): string | undefined => (runId ? testRunAttachmentUrl(runId, entry.path) : undefined);
  const step = (by: number) => {
    const next = images[openIndex + by];
    if (next) { setOpenPath(next.path); }
  };

  const markBroken = (entry) => setBroken((prev) => ({ ...prev, [entry.path]: true }));

  /** One file: what there is to see of it, and what it is called. */
  const tile = (entry) => {
    const url = urlOf(entry);
    const size = formatBytes(entry.size);
    const isVideo = entry.kind === 'video';
    const unavailable = !url || broken[entry.path];

    return (
      <figure key={entry.path} data-role="step-attachment" data-kind={entry.kind} className="min-w-0">
        {unavailable && (
          <div className="bg-muted text-muted-foreground flex h-28 items-center justify-center rounded-md border">
            {isVideo ? <Film className="size-5" /> : (url ? <ImageOff className="size-5" /> : <ImageIcon className="size-5" />)}
          </div>
        )}

        {!unavailable && isVideo && (
          <video
            controls
            preload="metadata"
            src={url}
            className="bg-muted w-full rounded-md border"
            onError={() => markBroken(entry)}
          />
        )}

        {/* A tile is always the same height, and the picture keeps its
            shape inside it: a screenshot of one element can be a strip a few
            pixels high, and filling the tile with it would show a blur of
            its middle. Only a picture taller than the tile is cut, from the
            top down, which is where a page starts */}
        {!unavailable && !isVideo && (
          <button
            type="button"
            title="Open at its real size"
            onClick={() => setOpenPath(entry.path)}
            className="bg-muted hover:ring-ring flex h-28 w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-md border hover:ring-2"
          >
            <img
              src={url}
              alt={entry.name}
              loading="lazy"
              className="max-h-full w-full object-cover object-top"
              onError={() => markBroken(entry)}
            />
          </button>
        )}

        <figcaption className="mt-1 flex items-baseline gap-1.5 text-xs">
          <span className="truncate" title={entry.name}>{entry.name}</span>
          {size && <span className="text-muted-foreground shrink-0 font-mono text-[10px]">{size}</span>}
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              title="Open in a new tab"
              className="text-muted-foreground hover:text-foreground ml-auto shrink-0"
            >
              <ExternalLink className="size-3" />
              <span className="sr-only">Open {entry.name} in a new tab</span>
            </a>
          )}
        </figcaption>
      </figure>
    );
  };

  return (
    <div data-role="step-attachments" className="flex flex-col gap-3 pt-1">
      {/* Pictures together, recordings under them: they arrive interleaved --
          the gif is the last thing a step leaves -- and a grid with a player
          in the middle of it reads as two lists */}
      {images.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
          {images.map(tile)}
        </div>
      )}
      {videos.map((entry) => (
        <div key={entry.path} className="max-w-lg">{tile(entry)}</div>
      ))}

      <Dialog open={Boolean(open)} onOpenChange={(next: boolean) => { if (!next) { setOpenPath(null); } }}>
        <DialogContent
          className="sm:max-w-[min(72rem,calc(100%-2rem))]"
          onKeyDown={(event: React.KeyboardEvent) => {
            if (event.key === 'ArrowLeft') { step(-1); }
            if (event.key === 'ArrowRight') { step(1); }
          }}
        >
          <DialogHeader>
            <DialogTitle className="pr-6 text-base">{open?.name}</DialogTitle>
            <DialogDescription>
              {[
                images.length > 1 ? `${openIndex + 1} of ${images.length}` : null,
                formatBytes(open?.size),
              ].filter(Boolean).join(' · ') || 'Screenshot'}
            </DialogDescription>
          </DialogHeader>

          {open && (
            <div className="bg-muted flex max-h-[72vh] justify-center overflow-auto rounded-md border">
              <img src={urlOf(open)} alt={open.name} className="max-w-full self-start" />
            </div>
          )}

          {images.length > 1 && (
            <div className="flex justify-between">
              <Button variant="ghost" size="sm" disabled={openIndex <= 0} onClick={() => step(-1)}>
                <ChevronLeft className="size-4" /> Previous
              </Button>
              <Button variant="ghost" size="sm" disabled={openIndex >= images.length - 1} onClick={() => step(1)}>
                Next <ChevronRight className="size-4" />
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default StepAttachments;
