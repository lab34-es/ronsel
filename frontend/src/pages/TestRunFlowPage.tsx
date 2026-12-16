import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, ChevronRight, History } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import Notebook from '@/components/flow/Notebook';
import StepCell from '@/components/flow/StepCell';
import Markdown from '@/components/shared/Markdown';
import { testRunsApi } from '@/services/api';
import { runLabel, testRunUrl } from '@/lib/testRuns';

const STATUS_BADGES = {
  passed: { label: 'Passed', variant: 'success' },
  failed: { label: 'Failed', variant: 'destructive' },
};

/**
 * One flow of a test run, read back from the stored copy: the document as it
 * was executed, with each step's recorded result rendered under its block —
 * the same output cell the live run showed, minus the liveness.
 */
export function TestRunFlowPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const file = searchParams.get('path') || '';

  const [flow, setFlow] = useState<any>(null);
  const [error, setError] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    setFlow(null);
    setError(null);

    testRunsApi.getFlow(id, file)
      .then((response) => !cancelled && setFlow(response.data))
      .catch((ex) => !cancelled && setError(ex.response?.data?.error || ex.message));

    return () => { cancelled = true; };
  }, [id, file]);

  if (error) {
    return (
      <div className="mx-auto w-full max-w-4xl p-6">
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Could not open this stored flow</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!flow) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const badge = flow.testRun && STATUS_BADGES[flow.testRun.status];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* Header: a bar across the panel, like the toolbar of a flow -- the
          notebook under it centres itself, index included */}
      <div className="bg-background/95 sticky top-0 z-10 border-b px-[1.375rem] py-3 backdrop-blur">
        <div className="w-full">
          <div className="text-muted-foreground flex items-center gap-1 text-xs">
            <Link to="/test-runs" className="hover:text-foreground inline-flex items-center gap-1">
              <History className="size-3.5" /> Test runs
            </Link>
            <ChevronRight className="size-3" />
            <Link to={testRunUrl(id)} className="hover:text-foreground font-mono">
              {flow.testRun?.startedAt ? runLabel({ times: { start: Date.parse(flow.testRun.startedAt) } }) : id}
            </Link>
            <ChevronRight className="size-3" />
            <span className="font-mono">{flow.file}</span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="truncate text-lg font-bold tracking-tight">{flow.title}</h1>
            {badge && <Badge variant={badge.variant}>{badge.label}</Badge>}
            {flow.testRun?.environment && (
              <Badge variant="outline" className="font-mono">{flow.testRun.environment}</Badge>
            )}
          </div>
        </div>
      </div>

      {/* The document, with the stored output under each step, and the same
          index beside it the flow has while it is being written */}
      <Notebook flow={flow} results={flow.results}>
        <div className="stored-notebook">
          {flow.testRun?.error && (
            <Alert variant="destructive" className="mb-4">
              <AlertCircle />
              <AlertTitle>This run failed</AlertTitle>
              <AlertDescription>{flow.testRun.error}</AlertDescription>
            </Alert>
          )}

          {flow.segments.map((segment, index) => {
            if (segment.type !== 'step') {
              return <Markdown key={index}>{segment.content}</Markdown>;
            }

            const step = (flow.steps || []).find(
              (candidate) => candidate && candidate.stepIndex === segment.stepIndex
            );
            const result = flow.results?.[segment.stepIndex];

            return (
              <StepCell
                key={index}
                segment={segment}
                step={step}
                stepData={result}
                enabled={step?.enabled !== false}
                runId={flow.runId || id}
              />
            );
          })}
        </div>
      </Notebook>
    </div>
  );
}

export default TestRunFlowPage;
