import { ChevronDown, Hash, ListOrdered, Plus, Table2, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { resolveTemplate } from '../../core/templates/TemplateEngine';
import type { SequenceVariable } from '../../types';

interface SequenceVariableBuilderProps {
  variables: SequenceVariable[];
  messageTemplate: string;
  recipientPreview: string;
  onChange: (next: SequenceVariable[]) => void;
  onInsertToken: (token: string) => void;
}

const iconProps = { size: 14, strokeWidth: 1.5 };

export function SequenceVariableBuilder({
  variables,
  messageTemplate,
  recipientPreview,
  onChange,
  onInsertToken,
}: SequenceVariableBuilderProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const [expanded, setExpanded] = useState(false);
  const [listDrafts, setListDrafts] = useState<Record<number, string>>({});

  const isOpen = expanded || variables.length > 0;

  const addVariable = () => {
    const usedNames = new Set(variables.map((v) => v.name.trim().toUpperCase()));
    let idx = variables.length + 1;
    while (usedNames.has(`V${idx}`)) idx++;
    const nextName = `V${idx}`;

    const newVar: SequenceVariable =
      variables.length === 0
        ? { name: nextName, type: 'number', start: 1, step: 1 }
        : { name: nextName, type: 'list', items: ['phone', 'PC', 'laptop'], mode: 'cycle' };

    setExpanded(true);
    onChange([...variables, newVar]);
  };

  const updateAt = (index: number, nextVar: SequenceVariable) => {
    onChange(variables.map((v, i) => (i === index ? nextVar : v)));
  };

  const removeAt = (index: number) => {
    setListDrafts((prev) => {
      const next: Record<number, string> = {};
      for (const [k, val] of Object.entries(prev)) {
        const num = Number(k);
        if (num < index) next[num] = val;
        else if (num > index) next[num - 1] = val;
      }
      return next;
    });
    const remaining = variables.filter((_, i) => i !== index);
    onChange(remaining);
    if (remaining.length === 0) setExpanded(false);
  };

  const sampleTemplate = useMemo(() => {
    if (messageTemplate.trim()) return messageTemplate;
    if (variables.length >= 2) {
      return `Day {${variables[0]!.name || 'V1'}} of asking {recipient} for {${variables[1]!.name || 'V2'}}`;
    }
    const first = variables[0]?.name || 'V1';
    return `Day {${first}} of asking {recipient} for a phone`;
  }, [messageTemplate, variables]);

  const previewRows = useMemo(() => {
    if (variables.length === 0) return [];
    const target = recipientPreview.trim() || 'A1';
    return [0, 1, 2].map((runIdx) => ({
      runNumber: runIdx + 1,
      text: resolveTemplate(sampleTemplate, {
        recipient: target,
        currentCount: runIdx,
        sequenceVariables: variables,
        rng: () => 0,
      }),
    }));
  }, [variables, sampleTemplate, recipientPreview]);

  return (
    <div ref={scopeRef} className="neu-inset shadow-neu-inset space-y-3 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left text-xs font-medium text-fg"
        >
          <Table2 {...iconProps} className="text-fg-2" />
          <span>Excel sequence variables</span>
          {variables.length > 0 && (
            <span className="neu-keycap px-1.5 font-mono text-[10px] text-fg">
              {variables.length} active
            </span>
          )}
          <ChevronDown
            size={13}
            strokeWidth={1.5}
            className={`text-fg-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          />
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          {variables.map((v, idx) => {
            const clean = v.name.trim();
            if (!clean) return null;
            return (
              <button
                key={`${clean}-${idx}`}
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  onInsertToken(`{${clean}}`);
                }}
                title={`Insert {${clean}} into message`}
                className="neu-keycap cursor-pointer font-mono text-[11px] text-fg transition-colors hover:border-white/25"
              >
                {`{${clean}}`}
              </button>
            );
          })}

          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              addVariable();
            }}
            className="neu-btn h-7 gap-1 px-2.5 text-xs"
          >
            <Plus size={13} strokeWidth={1.5} />
            <span>+ Add variable</span>
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="space-y-3 border-t border-hairline pt-3">
          {variables.length === 0 ? (
            <p className="text-xs text-fg-3">
              Create autofill series like <span className="font-mono text-fg-2">{'{V1}'}</span> (1, 2, 3...) or{' '}
              <span className="font-mono text-fg-2">{'{V2}'}</span> (phone, PC, laptop) that advance on every scheduled run.
            </p>
          ) : (
            <>
              <div className="space-y-2.5">
                {variables.map((v, idx) => {
                  const rawListText =
                    v.type === 'list' ? (listDrafts[idx] ?? v.items.join(', ')) : '';

                  return (
                    <div
                      key={idx}
                      className="space-y-2 rounded-xl border border-hairline bg-obsidian/45 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <label className="sr-only" htmlFor={`seq-var-name-${idx}`}>
                            Variable name
                          </label>
                          <input
                            id={`seq-var-name-${idx}`}
                            type="text"
                            value={v.name}
                            onChange={(e) =>
                              updateAt(idx, {
                                ...v,
                                name: e.target.value.replace(/[^A-Za-z0-9_]/g, ''),
                              })
                            }
                            placeholder="V1"
                            className="neu-inset h-8 w-20 bg-transparent px-2.5 font-mono text-xs font-medium text-fg outline-none"
                          />

                          <div className="neu-inset flex h-8 items-center gap-1 p-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateAt(idx, {
                                  name: v.name,
                                  type: 'number',
                                  start: 1,
                                  step: 1,
                                })
                              }
                              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                                v.type === 'number' ? 'bg-white/10 text-fg' : 'text-fg-3'
                              }`}
                            >
                              <Hash size={11} strokeWidth={1.5} />
                              <span>Number</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const defaultItems = ['phone', 'PC', 'laptop'];
                                setListDrafts((prev) => ({
                                  ...prev,
                                  [idx]: defaultItems.join(', '),
                                }));
                                updateAt(idx, {
                                  name: v.name,
                                  type: 'list',
                                  items: defaultItems,
                                  mode: 'cycle',
                                });
                              }}
                              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                                v.type === 'list' ? 'bg-white/10 text-fg' : 'text-fg-3'
                              }`}
                            >
                              <ListOrdered size={11} strokeWidth={1.5} />
                              <span>List</span>
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {v.name.trim() && (
                            <button
                              type="button"
                              onClick={(e) => {
                                bouncePress(e.currentTarget);
                                onInsertToken(`{${v.name.trim()}}`);
                              }}
                              className="neu-keycap cursor-pointer px-2 font-mono text-[10px] text-fg-2 hover:text-fg"
                            >
                              Insert {`{${v.name.trim()}}`}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove variable ${v.name}`}
                            onClick={() => removeAt(idx)}
                            className="neu-btn h-7 w-7 px-0 text-fg-3 hover:text-accent-tiktok-2"
                          >
                            <Trash2 size={13} strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>

                      {v.type === 'number' ? (
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="space-y-1 text-[11px] text-fg-3">
                            <span>Start value</span>
                            <input
                              type="number"
                              value={v.start}
                              onChange={(e) =>
                                updateAt(idx, { ...v, start: Number(e.target.value) || 0 })
                              }
                              className="neu-inset h-8 w-full bg-transparent px-2.5 font-mono text-xs tabular-nums text-fg outline-none"
                            />
                          </label>
                          <label className="space-y-1 text-[11px] text-fg-3">
                            <span>Step (+N)</span>
                            <input
                              type="number"
                              value={v.step}
                              onChange={(e) =>
                                updateAt(idx, { ...v, step: Number(e.target.value) || 0 })
                              }
                              className="neu-inset h-8 w-full bg-transparent px-2.5 font-mono text-xs tabular-nums text-fg outline-none"
                            />
                          </label>
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                          <label className="space-y-1 text-[11px] text-fg-3">
                            <span>Comma-separated list items</span>
                            <input
                              type="text"
                              value={rawListText}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setListDrafts((prev) => ({ ...prev, [idx]: raw }));
                                updateAt(idx, {
                                  ...v,
                                  items: raw
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                });
                              }}
                              placeholder="phone, PC, laptop"
                              className="neu-inset h-8 w-full bg-transparent px-2.5 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                            />
                          </label>

                          <button
                            type="button"
                            onClick={() =>
                              updateAt(idx, {
                                ...v,
                                mode: v.mode === 'cycle' ? 'clamp' : 'cycle',
                              })
                            }
                            className="neu-btn h-8 px-2.5 font-mono text-[11px] text-fg-2"
                            title={
                              v.mode === 'cycle'
                                ? 'Repeats from item 1 after reaching end of list'
                                : 'Holds final item once end of list is reached'
                            }
                          >
                            {v.mode === 'cycle' ? 'Mode: Cycle' : 'Mode: Clamp last'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 3-Row Live Excel Autofill Series Preview Table */}
              <div className="overflow-hidden rounded-xl border border-hairline bg-obsidian/55">
                <div className="border-b border-hairline px-3 py-1.5 font-mono text-[10px] text-fg-3">
                  Live Excel series preview ({messageTemplate.trim() ? 'your message' : 'sample formula'})
                </div>
                <div className="divide-y divide-hairline">
                  {previewRows.map((row) => (
                    <div
                      key={row.runNumber}
                      className="grid grid-cols-[56px_1fr] items-baseline gap-2 px-3 py-1.5 text-xs"
                    >
                      <span className="font-mono text-[11px] tabular-nums text-fg-3">
                        Run {row.runNumber}:
                      </span>
                      <span className="break-words text-fg">{row.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
