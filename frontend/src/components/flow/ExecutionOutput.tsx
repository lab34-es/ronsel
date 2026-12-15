import React from 'react';
import { AlertCircle, CheckCircle2, ChevronRight, CircleDashed, Keyboard, Loader2, MinusCircle, XCircle } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import CodeBlock from '@/components/shared/CodeBlock';
import StepAttachments from '@/components/flow/StepAttachments';
import StepInput from '@/components/flow/StepInput';
import { cn } from '@/lib/utils';

const STATUS_META = {
  running: { label: 'Running', variant: 'info', Icon: Loader2, iconClass: 'animate-spin' },
  passed: { label: 'Passed', variant: 'success', Icon: CheckCircle2 },
  failed: { label: 'Failed', variant: 'destructive', Icon: XCircle },
  error: { label: 'Error', variant: 'destructive', Icon: AlertCircle },
  skipped: { label: 'Skipped', variant: 'secondary', Icon: MinusCircle },
};

const formatDuration = (times) => {
  if (!times?.start || !times?.end) { return null; }
  const ms = times.end - times.start;
  if (ms < 1000) { return `${ms} ms`; }
  return `${(ms / 1000).toFixed(2)} s`;
};

const asJson = (value) => JSON.stringify(value, null, 2);

function Section({ title, defaultOpen = false, badge, children }: {
  title?: any;
  defaultOpen?: boolean;
  badge?: any;
  children?: any;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="group/section">
      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-1 py-1 text-xs font-medium">
        <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/section:rotate-90" />
        {title}
        {badge}
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-2 pl-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Everything the runner knows about a failure.
 *
 * The name and the message are the headline, but plenty of errors keep what
 * actually went wrong somewhere else: a database connection refused arrives
 * as an `AggregateError` whose own message is empty and whose two
 * `ECONNREFUSED` errors are in `causes`. Those, the driver's extra fields and
 * the stack are what the terminal has always shown; they are folded away here
 * rather than left out.
 */
function ErrorReport({ error }) {
  if (!error) { return null; }

  const causes = error.causes || [];
  const details = Object.entries<any>(error.details || {});
  const hasMore = causes.length > 0 || details.length > 0 || Boolean(error.stack);

  return (
    <div className="border-destructive/40 bg-destructive/5 mb-2 rounded-md border px-3 py-2 text-xs">
      <p className="text-destructive flex flex-wrap items-center gap-2 font-semibold">
        {error.name || 'Error'}
        {error.code !== undefined && error.code !== null && (
          <Badge variant="outline" className="font-mono text-xs">{String(error.code)}</Badge>
        )}
      </p>
      <p className="mt-0.5 font-mono break-words">{error.message}</p>

      {hasMore && (
        <Section title="Error details">
          {causes.length > 0 && (
            <ul className="mb-2 space-y-1">
              {causes.map((cause, index) => (
                <li key={index} className="font-mono text-xs break-words">
                  <span className="text-muted-foreground">{cause.name}</span>{' '}
                  {cause.message}
                  {cause.code !== undefined && cause.code !== null && (
                    <span className="text-muted-foreground"> ({String(cause.code)})</span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {details.length > 0 && (
            <ul className="mb-2 space-y-1">
              {details.map(([key, value]) => (
                <li key={key} className="font-mono text-xs break-words">
                  <span className="text-muted-foreground">{key}:</span> {String(value)}
                </li>
              ))}
            </ul>
          )}

          {error.stack && <CodeBlock code={error.stack} />}
        </Section>
      )}
    </div>
  );
}

function TestReport({ report }) {
  if (!report) { return null; }

  const aspects = Object.entries<any>(report).filter(([key, value]) => key !== 'hasErrors' && Array.isArray(value));

  if (!report.hasErrors) {
    return (
      <div className="text-success flex items-center gap-1.5 text-sm">
        <CheckCircle2 className="size-4" /> All assertions passed
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {aspects.map(([aspect, errors]) => {
        if (!errors.length) {
          return (
            <div key={aspect} className="text-success flex items-center gap-1.5 text-xs">
              <CheckCircle2 className="size-3.5" /> {aspect}: passed
            </div>
          );
        }

        return (
          <div key={aspect} className="space-y-2">
            <div className="text-destructive flex items-center gap-1.5 text-xs font-semibold">
              <XCircle className="size-3.5" /> {aspect}: {errors.length} failed assertion{errors.length > 1 ? 's' : ''}
            </div>
            {errors.map((error, index) => (
              <div key={index} className="border-destructive/40 bg-destructive/5 space-y-1 rounded-md border px-3 py-2 text-xs">
                <p className="font-medium">{error.message}</p>
                {'expression' in error && (
                  <p className="font-mono text-xs">
                    <span className="text-muted-foreground">expression:</span> {error.expression}
                  </p>
                )}
                {'expected' in error && (
                  <p className="font-mono text-xs">
                    <span className="text-success">expected:</span> {asJson(error.expected)}
                  </p>
                )}
                {('actual' in error || 'actualValue' in error) && (
                  <p className="font-mono text-xs">
                    <span className="text-destructive">actual:</span>{' '}
                    {asJson('actual' in error ? error.actual : error.actualValue)}
                  </p>
                )}
                {'errors' in error && Array.isArray(error.errors) && error.errors.map((sub, subIndex) => (
                  <p key={subIndex} className="font-mono text-xs">{asJson(sub)}</p>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The notebook "output cell": live execution details rendered below a step's
 * code block (status, request, response, assertions, errors), and what the
 * step left to be looked at: the screenshots and recordings of a browser
 * step, which are files of the test run `runId` names.
 */
export function ExecutionOutput({ stepData, inputRequest = null, onAnswerInput = null, runId = null }) {
  const execution = stepData?.execution;

  if (!stepData || !execution) {
    return null;
  }

  // A step stopped on a question is running, but saying so alone would read
  // as "working on it" when in fact it is waiting for the person
  const waiting = Boolean(inputRequest && onAnswerInput);

  const meta = STATUS_META[execution.status] || {
    label: execution.status || 'Pending', variant: 'secondary', Icon: CircleDashed,
  };
  const duration = formatDuration(execution.times);

  // A step the run walked past has nothing to show but the fact: its
  // `parameters` are what the document says it would have sent, not a request
  // anybody made
  const skipped = execution.status === 'skipped';
  const response = skipped ? null : stepData.response;
  const request = skipped ? null : (stepData.request || stepData.parameters);
  const responseStatus = response?.status;
  const attachments = Array.isArray(stepData.attachments) ? stepData.attachments : [];

  const canInspect = Boolean(response || stepData.testReport || (request && Object.keys(request).length));
  const failed = execution.status === 'failed' || execution.status === 'error' || stepData.testReport?.hasErrors;

  return (
    <div className="step-result" data-role="execution-output" data-status={execution.status}>
      <details key={failed ? 'failure' : 'normal'} open={failed || undefined}>
        <summary className="result-summary" onClick={canInspect ? undefined : (e) => e.preventDefault()}>
          {waiting ? (
            <Badge variant="info" className="gap-1">
              <Keyboard className="size-3" /> Waiting for input
            </Badge>
          ) : (
            <Badge variant={meta.variant} className="gap-1">
              <meta.Icon className={cn('size-3', meta.iconClass)} /> {meta.label}
            </Badge>
          )}
          {duration && <span className="text-muted-foreground font-mono text-xs">{duration}</span>}
          {execution.attempt > 0 && (
            <Badge variant="warning" className="text-xs">retry #{execution.attempt}</Badge>
          )}
          {responseStatus !== undefined && responseStatus !== null && (
            <Badge variant={responseStatus < 400 ? 'secondary' : 'destructive'} className="font-mono text-xs">
              HTTP {responseStatus}
            </Badge>
          )}
          {canInspect && (
            <span className="inspect-result">
              Details <ChevronRight className="size-4" />
            </span>
          )}
        </summary>

        <div className="result-details">
          {/* Request (parameters after replacers were applied) */}
          {request && Object.keys(request).length > 0 && (
            <Section title="Request">
              <CodeBlock code={asJson(request)} language="json" />
            </Section>
          )}

          {/* Response */}
          {response && (
            <>
              {response.headers && Object.keys(response.headers).length > 0 && (
                <Section title="Response headers">
                  <CodeBlock code={asJson(response.headers)} language="json" />
                </Section>
              )}
              <Section title="Response body">
                {response.body !== undefined && response.body !== null && response.body !== '' ? (
                  <CodeBlock
                    code={typeof response.body === 'string' ? response.body : asJson(response.body)}
                    language={typeof response.body === 'string' ? undefined : 'json'}
                  />
                ) : (
                  <p className="text-muted-foreground text-xs">Empty body</p>
                )}
              </Section>
            </>
          )}

          {/* Test report */}
          {stepData.testReport && (
            <Section
              title="Tests"
              defaultOpen
              badge={
                stepData.testReport.hasErrors
                  ? <Badge variant="destructive" className="ml-1 text-xs">failed</Badge>
                  : <Badge variant="success" className="ml-1 text-xs">passed</Badge>
              }
            >
              <TestReport report={stepData.testReport} />
            </Section>
          )}
        </div>
      </details>
      {(waiting || execution.error || attachments.length > 0) && (
        <div className="px-4 pb-3">
          {/* What the step is asking the person for, if anything */}
          {waiting && <StepInput request={inputRequest} onAnswer={onAnswerInput} />}

          {/* Runner error */}
          <ErrorReport error={execution.error} />

          {/* Screenshots and recordings, each one as soon as it is written. Open
              from the start: a picture is the one thing here that is read at a
              glance, and on a failure it is usually the answer */}
          {attachments.length > 0 && (
            <Section
              title="Attachments"
              defaultOpen
              badge={<Badge variant="secondary" className="ml-1 text-xs">{attachments.length}</Badge>}
            >
              <StepAttachments attachments={attachments} runId={runId} />
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

export default ExecutionOutput;
