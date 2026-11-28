import { MessageSquareOff, PenLine, RefreshCw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { generateSpintaxTemplate } from '../../core/ai/SpintaxCopilot';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import {
  countSpintaxPermutations,
  hasTemplateTokens,
  resolveTemplate,
} from '../../core/templates/TemplateEngine';
import type { CopilotTone, PlatformType, SequenceVariable } from '../../types';

interface MessageInputProps {
  value: string;
  subject?: string;
  platform?: PlatformType;
  recipientPreview?: string;
  sequenceVariables?: SequenceVariable[];
  stopOnReply?: boolean;
  onChange: (value: string) => void;
  onSubjectChange?: (subject: string) => void;
  onStopOnReplyChange?: (enabled: boolean) => void;
  onSubmitShortcut?: () => void;
  maxLength?: number;
}

const TOKENS: [label: string, snippet: string][] = [
  ['{a|b}', '{Hi|Hello|Hey}'],
  ['{recipient}', '{recipient}'],
  ['{count}', '{count}'],
  ['{day}', '{day}'],
  ['{time}', '{time}'],
  ['{date}', '{date}'],
  ['{random_id}', '{random_id}'],
];

const TONES: [id: CopilotTone, label: string][] = [
  ['casual', 'Casual'],
  ['professional', 'Professional'],
  ['direct', 'Direct'],
  ['persuasive', 'Persuasive'],
];

export function MessageInput({
  value,
  subject = '',
  platform,
  recipientPreview = '',
  sequenceVariables,
  stopOnReply = true,
  onChange,
  onSubjectChange,
  onStopOnReplyChange,
  onSubmitShortcut,
  maxLength = 1000,
}: MessageInputProps) {
  const { scopeRef, createTimeline, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const subjectRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const copilotRef = useRef<HTMLDivElement | null>(null);
  const activeFieldRef = useRef<'subject' | 'body'>('body');

  const [spinCount, setSpinCount] = useState(0);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [topic, setTopic] = useState('');
  const [tone, setTone] = useState<CopilotTone>('professional');
  const [generating, setGenerating] = useState(false);
  const [lastSource, setLastSource] = useState<string | null>(null);

  const showSubject = platform === 'gmail' && Boolean(onSubjectChange);
  const subjectDynamic = useMemo(
    () => (showSubject && subject ? hasTemplateTokens(subject, sequenceVariables) : false),
    [showSubject, subject, sequenceVariables],
  );
  const bodyDynamic = useMemo(
    () => hasTemplateTokens(value, sequenceVariables),
    [value, sequenceVariables],
  );
  const dynamicActive = subjectDynamic || bodyDynamic;
  const permutations = useMemo(
    () =>
      dynamicActive
        ? countSpintaxPermutations(value) * (showSubject && subject ? countSpintaxPermutations(subject) : 1)
        : 1,
    [dynamicActive, value, showSubject, subject],
  );
  const resolvedSubjectPreview = useMemo(() => {
    if (!showSubject || !subject.trim()) return '';
    return resolveTemplate(subject, {
      recipient: recipientPreview,
      currentCount: spinCount,
      sequenceVariables,
    });
  }, [showSubject, subject, recipientPreview, spinCount, sequenceVariables]);
  const resolvedPreview = useMemo(() => {
    if (!dynamicActive) return '';
    return resolveTemplate(value, {
      recipient: recipientPreview,
      currentCount: spinCount,
      sequenceVariables,
    });
  }, [dynamicActive, value, recipientPreview, spinCount, sequenceVariables]);

  const toggleCopilot = () => {
    const next = !copilotOpen;
    setCopilotOpen(next);
    if (next) {
      requestAnimationFrame(() => {
        if (copilotRef.current) {
          createTimeline().fromTo(
            copilotRef.current,
            { autoAlpha: 0, y: -6 },
            { autoAlpha: 1, y: 0, duration: 0.22, ease: 'power2.out' },
          );
        }
      });
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await generateSpintaxTemplate(topic || 'Follow-up on our quote', tone, platform);
      onChange(res.template.slice(0, maxLength));
      setLastSource(res.source);
    } finally {
      setGenerating(false);
    }
  };

  const insertToken = (snippet: string) => {
    if (showSubject && activeFieldRef.current === 'subject' && onSubjectChange) {
      const subEl = subjectRef.current;
      const maxSub = 240;
      if (!subEl) {
        onSubjectChange((subject + (subject && !subject.endsWith(' ') ? ' ' : '') + snippet).slice(0, maxSub));
        return;
      }
      const start = subEl.selectionStart ?? subject.length;
      const end = subEl.selectionEnd ?? subject.length;
      const next = (subject.slice(0, start) + snippet + subject.slice(end)).slice(0, maxSub);
      onSubjectChange(next);
      requestAnimationFrame(() => {
        subEl.focus();
        const pos = Math.min(next.length, start + snippet.length);
        subEl.setSelectionRange(pos, pos);
      });
      return;
    }

    const el = textareaRef.current;
    if (!el) {
      onChange((value + (value && !value.endsWith(' ') ? ' ' : '') + snippet).slice(0, maxLength));
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = (value.slice(0, start) + snippet + value.slice(end)).slice(0, maxLength);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = Math.min(next.length, start + snippet.length);
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div ref={scopeRef} className="space-y-2">
      {showSubject && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="subject-input" className="text-xs font-medium text-fg-2">
              Subject <span className="text-fg-3">(optional)</span>
            </label>
            <span className="font-mono text-[11px] text-fg-3">Supports tokens</span>
          </div>
          <input
            ref={subjectRef}
            id="subject-input"
            type="text"
            maxLength={240}
            value={subject}
            onFocus={() => {
              activeFieldRef.current = 'subject';
            }}
            onChange={(e) => onSubjectChange?.(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                onSubmitShortcut?.();
              }
            }}
            placeholder="Subject line, e.g. Follow-up #{count} for {recipient} ({date})"
            className="neu-inset shadow-neu-inset h-10 w-full px-3.5 text-sm text-fg outline-none placeholder:text-fg-3"
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <label htmlFor="message-input" className="text-xs font-medium text-fg-2">
          {showSubject ? 'Email body' : 'Message'}
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              toggleCopilot();
            }}
            className={`neu-keycap cursor-pointer gap-1 px-2 transition-colors hover:text-fg ${
              copilotOpen ? 'text-fg' : ''
            }`}
          >
            <PenLine size={11} strokeWidth={1.5} />
            <span>Co-pilot</span>
          </button>

          <span className="font-mono text-xs tabular-nums text-fg-3">
            {value.length}/{maxLength}
          </span>
        </div>
      </div>

      {/* Collapsible AI Co-Pilot Spintax Generator Bar */}
      {copilotOpen && (
        <div ref={copilotRef} className="neu-inset shadow-neu-inset space-y-2.5 p-3">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleGenerate();
                }
              }}
              placeholder="Topic, e.g. Friendly follow-up on project quote"
              className="h-8 flex-1 bg-transparent text-xs text-fg outline-none placeholder:text-fg-3"
            />
            <button
              type="button"
              disabled={generating}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                void handleGenerate();
              }}
              className="neu-btn h-8 shrink-0 px-3 text-xs"
            >
              <span>{generating ? 'Drafting...' : 'Generate'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {TONES.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    setTone(id);
                  }}
                  className={`neu-keycap cursor-pointer px-2 ${
                    tone === id ? 'border-white/25 text-fg' : 'text-fg-3'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {lastSource && (
              <span className="font-mono text-[10px] text-fg-3">via {lastSource}</span>
            )}
          </div>
        </div>
      )}

      <textarea
        ref={textareaRef}
        id="message-input"
        rows={4}
        maxLength={maxLength}
        value={value}
        onFocus={() => {
          activeFieldRef.current = 'body';
        }}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            onSubmitShortcut?.();
          }
        }}
        placeholder="Write message or spintax, e.g. {Hi|Hello|Hey} {recipient}, checking in"
        className="neu-inset shadow-neu-inset block w-full resize-none px-3.5 py-3 text-sm leading-relaxed text-fg outline-none"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {TOKENS.map(([label, snippet]) => (
            <button
              key={label}
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                insertToken(snippet);
              }}
              className="neu-keycap cursor-pointer transition-colors hover:text-fg"
              title={`Insert ${snippet}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {onStopOnReplyChange && (
            <button
              type="button"
              role="switch"
              aria-checked={stopOnReply}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onStopOnReplyChange(!stopOnReply);
              }}
              title="Automatically stop remaining scheduled messages if recipient replies"
              className={`neu-keycap cursor-pointer gap-1 px-2 transition-colors hover:text-fg ${
                stopOnReply ? 'border-accent-whatsapp/40 text-fg' : 'text-fg-3'
              }`}
            >
              <MessageSquareOff size={11} strokeWidth={1.5} />
              <span>Stop on reply: {stopOnReply ? 'ON' : 'OFF'}</span>
            </button>
          )}
          <span className="hidden items-center gap-1 text-xs text-fg-3 sm:inline-flex">
            <kbd className="neu-keycap">Ctrl</kbd>
            <span>+</span>
            <kbd className="neu-keycap">Enter</kbd>
          </span>
        </div>
      </div>

      {dynamicActive && (
        <div className="neu-inset shadow-neu-inset space-y-1.5 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] tabular-nums text-fg-3">
              Preview · {permutations} {permutations === 1 ? 'variant' : 'permutations'}
            </span>
            <button
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                setSpinCount((c) => c + 1);
              }}
              className="flex items-center gap-1 font-mono text-[11px] text-fg-2 transition-colors hover:text-fg"
            >
              <RefreshCw size={12} strokeWidth={1.5} />
              <span>Spin</span>
            </button>
          </div>
          {resolvedSubjectPreview && (
            <p className="break-words font-mono text-[11px] text-fg-2">
              Subject: <span className="text-fg">{resolvedSubjectPreview}</span>
            </p>
          )}
          {resolvedPreview && <p className="break-words text-xs text-fg">{resolvedPreview}</p>}
        </div>
      )}
    </div>
  );
}
