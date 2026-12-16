import React, { useContext, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronRight } from 'lucide-react';

import { StepVisibility } from '@/context/StepVisibility';
import { Switch } from '@/components/ui/switch';
import CodeBlock from '@/components/shared/CodeBlock';
import ExecutionOutput from '@/components/flow/ExecutionOutput';
import { cn } from '@/lib/utils';

/**
 * A notebook cell for a ```step block: the step definition (YAML) with its
 * live execution output right below, like In[]/Out[] in a Python notebook.
 *
 * In the Document view the YAML is editable: `sourceEditor` replaces the
 * highlighted block with the textarea holding the step's own source, and
 * `onSourceClick` is what asks for it.
 *
 * The switch in the corner of the header is the step's `enabled` key: off
 * writes `enabled: false` into the YAML, and the run walks past the step.
 */
export function StepCell({
  segment,
  step,
  stepData,
  inputRequest = null,
  onAnswerInput = null,
  runId = null,
  sourceEditor = null,
  onSourceClick = null,
  enabled = true,
  onToggleEnabled = null,
}: any) {
  const application = step?.application;
  const method = step?.method;
  const visibility = useContext(StepVisibility);
  const [collapsed, setCollapsed] = useState(false);
  const number = segment.stepIndex + 1;
  const expanded = Boolean(sourceEditor) || !(visibility?.hidden.has(segment.stepIndex) ?? collapsed);
  const toggle = () => {
    if (visibility) visibility.toggle(segment.stepIndex);
    else setCollapsed(!collapsed);
  };

  return (
    <div
      data-role="step-cell"
      data-step={segment.stepIndex}
      data-enabled={enabled}
      data-status={stepData?.execution?.status}
      className="step-cell"
    >
      <div className="step-header">
        <button type="button" className="step-disclosure" onClick={toggle} aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} step ${number}`}>
          <ChevronRight className="size-4" />
          <span>Step {number}</span>
        </button>
        {application && (
          <span className="step-method">
            <Link to={`/applications/${encodeURIComponent(application)}`}>{application}</Link>
            {method && (
              <>
                <span aria-hidden="true">/</span>
                <Link to={`/applications/${encodeURIComponent(application)}?method=${encodeURIComponent(method)}`}>
                  {method}
                </Link>
              </>
            )}
          </span>
        )}
        {step?.description && (
          <span title={step.description} className="step-description">{step.description}</span>
        )}

        {/* The step's own switch, in the corner of its header */}
        <div className="ml-auto flex items-center gap-2">
          {!enabled && (
            <span className="text-muted-foreground text-xs">disabled</span>
          )}
          {onToggleEnabled && (
            <Switch
              checked={enabled}
              onCheckedChange={onToggleEnabled}
              aria-label={enabled ? 'Disable this step' : 'Enable this step'}
              title={enabled ? 'Disable this step' : 'Enable this step'}
            />
          )}
        </div>
      </div>

      {/* Step definition (YAML) — highlighted, or its own source while edited.
          A step that is off is dimmed, the way a disabled control is */}
      {expanded && (sourceEditor ? (
        <div className="step-source px-4 py-2">{sourceEditor}</div>
      ) : (
        <div
          onClick={onSourceClick || undefined}
          className={cn(onSourceClick && 'cursor-text', !enabled && 'opacity-50')}
        >
          <CodeBlock code={segment.content} language="yaml" className="step-source rounded-none border-0" />
        </div>
      ))}

      {/* Invalid step YAML */}
      {segment.error && (
        <div className="border-t border-destructive/40 bg-destructive/5 flex items-start gap-2 px-4 py-2 text-xs">
          <AlertTriangle className="text-destructive mt-0.5 size-3.5 shrink-0" />
          <span className="text-destructive font-mono">{segment.error}</span>
        </div>
      )}

      {/* Notebook-style execution output */}
      <ExecutionOutput
        stepData={stepData}
        inputRequest={inputRequest}
        onAnswerInput={onAnswerInput}
        runId={runId}
      />
    </div>
  );
}

export default StepCell;
