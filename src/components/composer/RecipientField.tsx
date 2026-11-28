import { AtSign, Hash, Mail, Phone, Upload, Users, Video } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { AdapterRegistry } from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { parseRecipientList, splitCsvLine } from '../../core/templates/BatchParser';
import type { PlatformType } from '../../types';

export interface BulkStaggerRange {
  minSec: number;
  maxSec: number;
}

interface RecipientFieldProps {
  platform: PlatformType;
  value: string;
  bulkMode: boolean;
  staggerRange: BulkStaggerRange;
  onChange: (value: string) => void;
  onBulkModeChange: (bulk: boolean) => void;
  onStaggerRangeChange: (next: BulkStaggerRange) => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };

function extractRecipientsFromFileText(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
  const extracted: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!);
    const first = (cols[0] ?? '').trim();
    if (i === 0 && /^(recipient|phone|handle|email)$/i.test(first)) continue;
    if (first) extracted.push(first);
  }
  return extracted.join('\n');
}

export function RecipientField({
  platform,
  value,
  bulkMode,
  staggerRange,
  onChange,
  onBulkModeChange,
  onStaggerRangeChange,
}: RecipientFieldProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const [touched, setTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const adapter = AdapterRegistry[platform];
  const trimmed = value.trim();

  const singleCheck = adapter.validateRecipient(value);
  const showSingleError = !bulkMode && touched && trimmed.length > 0 && !singleCheck.valid;

  const bulkParsed = useMemo(
    () => (bulkMode ? parseRecipientList(value, platform) : { valid: [], invalid: [] }),
    [bulkMode, value, platform],
  );

  const Icon =
    platform === 'whatsapp'
      ? Phone
      : platform === 'gmail'
        ? Mail
        : platform === 'youtube'
          ? Video
          : platform === 'facebook' && /^\d/.test(trimmed)
            ? Hash
            : AtSign;

  const handleDropFile = async (file: File | undefined) => {
    if (!file) return;
    const content = await file.text();
    const listText = extractRecipientsFromFileText(content);
    onBulkModeChange(true);
    onChange(value.trim() ? `${value.trim()}\n${listText}` : listText);
  };

  return (
    <div ref={scopeRef} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="recipient-input" className="text-xs font-medium text-fg-2">
          {bulkMode ? 'Recipients (unlimited bulk)' : 'Recipient'}
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onBulkModeChange(!bulkMode);
            }}
            className={`neu-keycap cursor-pointer gap-1 px-2 transition-colors hover:text-fg ${
              bulkMode ? 'text-fg' : ''
            }`}
          >
            <Users size={12} strokeWidth={1.5} />
            <span>{bulkMode ? 'Single mode' : 'Bulk / Paste list'}</span>
          </button>

          {!bulkMode && (
            <span className={`font-mono text-xs ${trimmed && singleCheck.valid ? 'text-accent-whatsapp' : 'text-fg-3'}`}>
              {trimmed && singleCheck.valid ? 'Format valid' : adapter.recipientPlaceholder}
            </span>
          )}
        </div>
      </div>

      {!bulkMode ? (
        <>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleDropFile(e.dataTransfer.files?.[0]);
            }}
            className={`neu-inset shadow-neu-inset flex h-10 items-center gap-2.5 px-3.5 ${
              showSingleError ? 'border-accent-tiktok-2/60' : dragging ? 'border-accent/60' : ''
            }`}
          >
            <Icon {...iconProps} className="shrink-0 text-fg-3" />
            <input
              id="recipient-input"
              type="text"
              value={value}
              onChange={(e) => {
                const next = e.target.value;
                if (/[\n,;]/.test(next)) {
                  onBulkModeChange(true);
                }
                onChange(next);
              }}
              onBlur={() => setTouched(true)}
              placeholder={adapter.recipientPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="w-full bg-transparent font-mono text-sm text-fg outline-none placeholder:text-fg-3"
            />
          </div>

          {showSingleError && singleCheck.hint && (
            <p className="text-xs text-accent-tiktok-2">{singleCheck.hint}</p>
          )}
        </>
      ) : (
        <div className="space-y-2.5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleDropFile(e.dataTransfer.files?.[0]);
            }}
            className={`neu-inset shadow-neu-inset p-3 ${dragging ? 'border-accent/60' : ''}`}
          >
            <textarea
              id="recipient-input"
              rows={4}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              spellCheck={false}
              placeholder={`Paste 1 to 1,000+ recipients (one per line or comma-separated) or drop a .csv/.txt file\ne.g. ${adapter.recipientPlaceholder}`}
              className="block w-full resize-none bg-transparent font-mono text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3"
            />

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2">
              <span className="font-mono text-[11px] tabular-nums text-fg-2">
                <span className="text-accent-whatsapp">{bulkParsed.valid.length} valid</span>
                {bulkParsed.invalid.length > 0 && (
                  <span className="text-accent-tiktok-2"> · {bulkParsed.invalid.length} invalid</span>
                )}
              </span>

              <div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  className="hidden"
                  onChange={(e) => void handleDropFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    fileRef.current?.click();
                  }}
                  className="flex items-center gap-1 font-mono text-[11px] text-fg-3 transition-colors hover:text-fg"
                >
                  <Upload size={12} strokeWidth={1.5} />
                  <span>Drop or upload CSV/TXT</span>
                </button>
              </div>
            </div>
          </div>

          {bulkParsed.valid.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {bulkParsed.valid.slice(0, 5).map((item) => (
                <span key={item} className="neu-keycap font-mono">
                  {item}
                </span>
              ))}
              {bulkParsed.valid.length > 5 && (
                <span className="font-mono text-[11px] tabular-nums text-fg-3">
                  +{bulkParsed.valid.length - 5} more
                </span>
              )}
            </div>
          )}

          {/* Anti-spam Stagger Gap Controls */}
          <div className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
            <span className="text-fg-2">Anti-spam stagger gap</span>
            <div className="flex items-center gap-1.5 font-mono tabular-nums">
              <input
                type="number"
                min={1}
                max={600}
                aria-label="Minimum stagger seconds"
                value={staggerRange.minSec}
                onChange={(e) => {
                  const minSec = Math.max(1, Number(e.target.value) || 15);
                  onStaggerRangeChange({
                    minSec,
                    maxSec: Math.max(minSec, staggerRange.maxSec),
                  });
                }}
                className="neu-inset h-7 w-14 bg-transparent text-center text-xs text-fg outline-none"
              />
              <span className="text-fg-3">to</span>
              <input
                type="number"
                min={staggerRange.minSec}
                max={1800}
                aria-label="Maximum stagger seconds"
                value={staggerRange.maxSec}
                onChange={(e) =>
                  onStaggerRangeChange({
                    minSec: staggerRange.minSec,
                    maxSec: Math.max(staggerRange.minSec, Number(e.target.value) || 45),
                  })
                }
                className="neu-inset h-7 w-14 bg-transparent text-center text-xs text-fg outline-none"
              />
              <span className="text-fg-3">sec</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
