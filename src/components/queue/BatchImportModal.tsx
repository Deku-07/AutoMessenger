import { Check, FileText, RefreshCw, TriangleAlert, Upload, Users, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AdapterRegistry, PLATFORMS } from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { evaluateThrottleRisk } from '../../core/scheduler/SafetyLimits';
import { VaultStorage } from '../../core/security/VaultStorage';
import { createSeededRng, parseBatchInput, rowsToJobDrafts } from '../../core/templates/BatchParser';
import { ROTATE_ALL_ACCOUNTS, type JobDraft, type PlatformType, type ScheduledJob } from '../../types';

interface BatchImportModalProps {
  initialPlatform: PlatformType;
  initialAccountId?: string;
  existingJobs: ScheduledJob[];
  onImport: (drafts: JobDraft[]) => void;
  onClose: () => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };
const PREVIEW_CAP = 100;
const timeFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });

const SAMPLE_BY_PLATFORM: Record<PlatformType, string> = {
  whatsapp: [
    'recipient, message, custom_time',
    '+14155550111, "{Hello|Hi|Hey} {recipient}, {confirming your slot|checking in today}",',
    '+14155550112, "{Hello|Hi|Hey} {there|friend}, status update #{random_id}",',
    '+14155550113, "{Hi|Hey} {recipient}, reminder for {date}",',
  ].join('\n'),
  instagram: [
    'recipient, message, custom_time',
    '@alex.studio, "{Hello|Hi|Hey} {recipient}, {loved your latest reel|great work this week}",',
    '@nordic.craft, "{Hello|Hey} {recipient}, sending the press kit over",',
    '@atelier.nine, "Checking in for {date} · ref {random_id}",',
  ].join('\n'),
  facebook: [
    'recipient, message, custom_time',
    '100089412301, "{Hi|Hello} {recipient}, your order update is ready",',
    '100089412302, "{Hey|Hello}, following up on your inquiry",',
  ].join('\n'),
  tiktok: [
    'recipient, message, custom_time',
    '@creator_one, "{Hey|Hi} {recipient}, collab brief attached",',
    '@motion_lab, "{Hello|Hey} {recipient}, quick check-in",',
  ].join('\n'),
  x: [
    'recipient, message, custom_time',
    '@dev_ops, "{Hey|Hi} {recipient}, release notes are live",',
    '@design_sys, "{Hello|Hey} {recipient}, sharing the build link",',
    '@infra_lead, "Ping at {time} · id {random_id}",',
  ].join('\n'),
  gmail: [
    'recipient, message, custom_time',
    'contact@example.com, "{Hello|Hi} {recipient}, following up on our proposal for {date}",',
    'ops@studio.io, "{Hi|Good day} {recipient}, status check #{random_id}",',
    'billing@company.org, "Quick reminder regarding invoice review at {time}",',
  ].join('\n'),
  youtube: [
    'recipient, message, custom_time',
    'dQw4w9WgXcQ, "{Great breakdown!|Loved this upload!} Sharing thoughts at {time}",',
    'https://www.youtube.com/watch?v=aqz-KE-bpKQ, "{Awesome production|Super clear walkthrough} · #{random_id}",',
  ].join('\n'),
};

export function BatchImportModal({
  initialPlatform,
  initialAccountId = ROTATE_ALL_ACCOUNTS,
  existingJobs,
  onImport,
  onClose,
}: BatchImportModalProps) {
  const vault = useSyncExternalStore(VaultStorage.subscribe, VaultStorage.getAll);
  const [platform, setPlatform] = useState<PlatformType>(initialPlatform);
  const [accountId, setAccountId] = useState<string>(initialAccountId || ROTATE_ALL_ACCOUNTS);
  const [rawText, setRawText] = useState<string>(SAMPLE_BY_PLATFORM[initialPlatform]);
  const [minDelaySec, setMinDelaySec] = useState(45);
  const [maxDelaySec, setMaxDelaySec] = useState(90);
  const [dragging, setDragging] = useState(false);
  const [baseTimestamp] = useState(() => Date.now() + 20_000);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const accounts = vault[platform];

  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    const dialog = scope.querySelector('.js-batch-panel');
    if (dialog) {
      tl.fromTo(dialog, { autoAlpha: 0, y: 16 }, { autoAlpha: 1, y: 0, duration: 0.28, ease: 'power2.out' });
    }
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = useMemo(
    () =>
      parseBatchInput(rawText, {
        platform,
        baseTimestamp,
        minDelaySec,
        maxDelaySec,
        rng: createSeededRng(42),
      }),
    [rawText, platform, baseTimestamp, minDelaySec, maxDelaySec],
  );

  const drafts = useMemo(
    () => rowsToJobDrafts(rows, platform, 15, accountId),
    [rows, platform, accountId],
  );

  const draftByLine = useMemo(() => {
    const validLines = rows.filter((r) => r.valid);
    const map = new Map<number, JobDraft>();
    validLines.forEach((r, idx) => {
      if (drafts[idx]) map.set(r.lineNumber, drafts[idx]!);
    });
    return map;
  }, [rows, drafts]);

  const throttle = useMemo(() => {
    const inNextHour = drafts.filter((d) => d.targetTimestamp <= baseTimestamp + 3_600_000).length;
    return evaluateThrottleRisk(platform, null, existingJobs, baseTimestamp, inNextHour, accountId);
  }, [platform, drafts, existingJobs, baseTimestamp, accountId]);

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setRawText(text);
  };

  const handleConfirm = () => {
    if (!drafts.length) return;
    onImport(drafts);
    onClose();
  };

  const previewSlice = rows.slice(0, PREVIEW_CAP);

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="Batch CSV contact importer"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="js-batch-panel glass-neu-panel bg-glass shadow-neu flex max-h-[90dvh] w-full max-w-4xl flex-col justify-between overflow-hidden p-6">
        <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-medium text-fg">Batch campaign importer</h2>
            <p className="text-xs text-fg-2">
              Unlimited CSV/TXT contacts · unique spintax wording per contact · optional round-robin sender rotation
            </p>
          </div>
          <button
            type="button"
            aria-label="Close importer"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn h-8 w-8 shrink-0 px-0"
          >
            <X {...iconProps} />
          </button>
        </div>

        <div className="my-4 space-y-4 overflow-y-auto pr-1">
          <div className="grid gap-4 md:grid-cols-[1fr_240px_auto] md:items-end">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-fg-2">Platform</span>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 md:grid-cols-7">
                {PLATFORMS.map((p) => {
                  const active = p === platform;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        setPlatform(p);
                        setAccountId(ROTATE_ALL_ACCOUNTS);
                        if (rawText === SAMPLE_BY_PLATFORM[platform]) {
                          setRawText(SAMPLE_BY_PLATFORM[p]);
                        }
                      }}
                      className={`neu-btn platform-${p} h-9 px-2 text-xs ${
                        active ? 'neu-btn--active' : 'text-fg-2'
                      }`}
                    >
                      <span className="platform-dot" />
                      <span className="truncate">{AdapterRegistry[p].displayName}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="batch-account-select" className="block text-xs font-medium text-fg-2">
                Sender routing
              </label>
              <div className="neu-inset shadow-neu-inset flex h-9 items-center gap-2 px-3">
                {accountId === ROTATE_ALL_ACCOUNTS ? (
                  <RefreshCw size={14} strokeWidth={1.5} className="shrink-0 text-fg-2" />
                ) : (
                  <Users size={14} strokeWidth={1.5} className="shrink-0 text-fg-3" />
                )}
                <select
                  id="batch-account-select"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full cursor-pointer bg-obsidian/0 text-xs text-fg outline-none [&>option]:bg-obsidian [&>option]:text-fg"
                >
                  <option value={ROTATE_ALL_ACCOUNTS}>
                    Rotate All ({accounts.length} {accounts.length === 1 ? 'account' : 'accounts'})
                  </option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.label} {acc.isDefault ? '(default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-end gap-2">
              <div className="space-y-1.5">
                <label htmlFor="stagger-min" className="block text-xs font-medium text-fg-2">
                  Min (s)
                </label>
                <input
                  id="stagger-min"
                  type="number"
                  min={1}
                  max={600}
                  value={minDelaySec}
                  onChange={(e) => setMinDelaySec(Math.max(1, Number(e.target.value) || 45))}
                  className="neu-inset shadow-neu-inset h-9 w-16 px-2 text-center font-mono text-xs tabular-nums text-fg outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="stagger-max" className="block text-xs font-medium text-fg-2">
                  Max (s)
                </label>
                <input
                  id="stagger-max"
                  type="number"
                  min={minDelaySec}
                  max={1800}
                  value={maxDelaySec}
                  onChange={(e) => setMaxDelaySec(Math.max(minDelaySec, Number(e.target.value) || 90))}
                  className="neu-inset shadow-neu-inset h-9 w-16 px-2 text-center font-mono text-xs tabular-nums text-fg outline-none"
                />
              </div>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFileUpload(e.dataTransfer.files?.[0]);
            }}
            className="space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="batch-csv-input" className="text-xs font-medium text-fg-2">
                CSV / TXT rows (<span className="font-mono">recipient, message, custom_time</span>)
              </label>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  className="hidden"
                  onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    setRawText(SAMPLE_BY_PLATFORM[platform]);
                  }}
                  className="neu-btn h-8 px-2.5 text-xs"
                >
                  <FileText {...iconProps} />
                  <span>Sample</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    fileInputRef.current?.click();
                  }}
                  className="neu-btn h-8 px-2.5 text-xs"
                >
                  <Upload {...iconProps} />
                  <span>Upload CSV/TXT</span>
                </button>
              </div>
            </div>

            <textarea
              id="batch-csv-input"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              spellCheck={false}
              placeholder="Drop a .csv/.txt file here or paste recipient, message, custom_time"
              className={`neu-inset shadow-neu-inset block w-full resize-none px-3.5 py-2.5 font-mono text-xs leading-relaxed text-fg outline-none ${
                dragging ? 'border-accent/60' : ''
              }`}
            />
          </div>

          {throttle.exceeded && throttle.warning && (
            <div className="neu-inset shadow-neu-inset flex items-center gap-2.5 px-3.5 py-2.5 text-xs text-accent-instagram-2">
              <TriangleAlert {...iconProps} className="shrink-0" />
              <span>{throttle.warning}</span>
            </div>
          )}

          {/* Paginated/Capped Preview Table */}
          <div className="neu-inset shadow-neu-inset overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline text-fg-3">
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-3 py-2 font-medium">Sender</th>
                  <th className="px-3 py-2 font-medium">Recipient</th>
                  <th className="px-3 py-2 font-medium">Resolved message</th>
                  <th className="px-3 py-2 font-medium">Scheduled</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {previewSlice.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-fg-3">
                      Paste CSV rows or drop a file to preview staggered campaign
                    </td>
                  </tr>
                ) : (
                  previewSlice.map((row) => {
                    const resolved = draftByLine.get(row.lineNumber);
                    return (
                      <tr key={row.lineNumber} className="text-fg">
                        <td className="px-3 py-2 font-mono text-fg-3 tabular-nums">{row.lineNumber}</td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-fg-3">
                          {resolved?.accountLabel ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono">{row.recipient || '—'}</td>
                        <td className="max-w-[240px] truncate px-3 py-2 text-fg-2">
                          {resolved?.message ?? (row.message || '—')}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-fg-3 tabular-nums">
                          {row.valid ? timeFmt.format(row.targetTimestamp) : '—'}
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                row.valid ? 'bg-accent-whatsapp' : 'bg-accent-tiktok-2'
                              }`}
                            />
                            <span className={row.valid ? 'text-fg-2' : 'text-accent-tiktok-2'}>
                              {row.valid ? 'Ready' : row.error}
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            {rows.length > PREVIEW_CAP && (
              <div className="border-t border-hairline px-3 py-2 text-center font-mono text-[11px] text-fg-3 tabular-nums">
                Showing first {PREVIEW_CAP} of {rows.length} parsed contacts
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
          <span className="font-mono text-xs tabular-nums text-fg-3">
            {drafts.length} valid · {rows.length - drafts.length} skipped
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onClose();
              }}
              className="neu-btn h-10 px-4 text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={drafts.length === 0}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                handleConfirm();
              }}
              className="neu-btn neu-btn--primary h-10 px-5 text-xs"
            >
              <Check {...iconProps} />
              <span>Schedule {drafts.length} contacts</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
