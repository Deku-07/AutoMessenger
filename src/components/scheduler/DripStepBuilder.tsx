import { GitBranchPlus, Trash2 } from 'lucide-react';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { createDefaultFollowUpStep } from '../../core/scheduler/DripSequenceEngine';
import type { DelayUnit, DripStepDraft } from '../../types';

interface DripStepBuilderProps {
  steps: DripStepDraft[];
  onChange: (next: DripStepDraft[]) => void;
}

const iconProps = { size: 14, strokeWidth: 1.5 };
const UNITS: DelayUnit[] = ['minutes', 'hours', 'days'];

export function DripStepBuilder({ steps, onChange }: DripStepBuilderProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();

  const updateStep = (id: string, patch: Partial<DripStepDraft>) => {
    onChange(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeStep = (id: string) => {
    onChange(steps.filter((s) => s.id !== id));
  };

  const addStep = () => {
    onChange([...steps, createDefaultFollowUpStep(steps.length)]);
  };

  return (
    <div ref={scopeRef} className="space-y-3">
      {steps.length > 0 && (
        <div className="space-y-3 border-l border-hairline pl-3.5">
          {steps.map((step, idx) => (
            <div key={step.id} className="neu-inset shadow-neu-inset space-y-2.5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="font-mono font-medium text-fg">Step {idx + 2}</span>
                  <span className="text-fg-3">· after</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    aria-label={`Step ${idx + 2} delay`}
                    value={step.delayValue}
                    onChange={(e) =>
                      updateStep(step.id, { delayValue: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="neu-inset h-7 w-14 bg-transparent text-center font-mono text-xs tabular-nums text-fg outline-none"
                  />
                  <select
                    aria-label={`Step ${idx + 2} unit`}
                    value={step.delayUnit}
                    onChange={(e) => updateStep(step.id, { delayUnit: e.target.value as DelayUnit })}
                    className="neu-inset h-7 cursor-pointer bg-obsidian/0 px-2 text-xs text-fg outline-none [&>option]:bg-obsidian"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={step.onlyIfNoReply}
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      updateStep(step.id, { onlyIfNoReply: !step.onlyIfNoReply });
                    }}
                    className={`neu-keycap cursor-pointer px-2 ${
                      step.onlyIfNoReply ? 'border-accent-whatsapp/40 text-fg' : 'text-fg-3'
                    }`}
                    title="Only send this step if recipient has not replied to earlier steps"
                  >
                    {step.onlyIfNoReply ? 'If no reply' : 'Always send'}
                  </button>

                  <button
                    type="button"
                    aria-label={`Remove step ${idx + 2}`}
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      removeStep(step.id);
                    }}
                    className="text-fg-3 transition-colors hover:text-fg"
                  >
                    <Trash2 {...iconProps} />
                  </button>
                </div>
              </div>

              <textarea
                rows={2}
                value={step.message}
                onChange={(e) => updateStep(step.id, { message: e.target.value })}
                placeholder={`Step ${idx + 2} follow-up message (supports {spintax|variants} & {recipient})`}
                className="block w-full resize-none bg-transparent text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3"
              />
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={(e) => {
          bouncePress(e.currentTarget);
          addStep();
        }}
        className="neu-btn h-8 w-full justify-center gap-2 text-xs text-fg-2"
      >
        <GitBranchPlus {...iconProps} />
        <span>
          {steps.length === 0
            ? 'Add follow-up step (drip sequence)'
            : `Add step ${steps.length + 2}`}
        </span>
      </button>
    </div>
  );
}
