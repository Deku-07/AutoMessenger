import {
  Check,
  ChevronDown,
  Clock3,
  History,
  MessageSquareOff,
  MessageSquareReply,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AdapterRegistry, PLATFORMS } from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import {
  RecipientDirectory,
  normalizeRecipientHandle,
  type SavedRecipient,
} from '../../core/recipients/RecipientDirectory';
import { resolveTemplate } from '../../core/templates/TemplateEngine';
import type { ExecutionLog, PlatformType, ScheduledJob } from '../../types';

interface RecipientHubProps {
  jobs: ScheduledJob[];
  onComposeForRecipient: (platform: PlatformType, recipient: string) => void;
  onTogglePause: (id: string) => void;
  onToggleStopOnReply?: (id: string) => void;
  onMarkReplied?: (id: string) => void;
  onDelete: (id: string) => void;
  onRunNow: (id: string) => void;
}

interface UnifiedContactCard {
  key: string;
  savedId?: string;
  name: string;
  notes?: string;
  platforms: Partial<Record<PlatformType, string>>;
  upcomingJobs: ScheduledJob[];
  historyLogs: ExecutionLog[];
  totalDelivered: number;
  nextDueTimestamp: number | null;
}

interface ContactModalDraft {
  id?: string;
  name: string;
  notes: string;
  platforms: Record<PlatformType, string>;
}

const iconProps = { size: 15, strokeWidth: 1.5 };
const pad = (n: number) => String(n).padStart(2, '0');
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function emptyPlatformRecord(
  seed?: Partial<Record<PlatformType, string>>,
): Record<PlatformType, string> {
  return {
    whatsapp: seed?.whatsapp ?? '',
    instagram: seed?.instagram ?? '',
    facebook: seed?.facebook ?? '',
    tiktok: seed?.tiktok ?? '',
    x: seed?.x ?? '',
    gmail: seed?.gmail ?? '',
    youtube: seed?.youtube ?? '',
  };
}

function formatCadence(job: ScheduledJob): string {
  if (job.mode === 'BURST_N') return `Burst ${job.maxRepeats}× (1s gap)`;
  if (job.mode === 'SPECIFIC_TIME') return 'Single send';
  const mins = job.intervalMinutes;
  if (mins >= 1440 && mins % 1440 === 0) return `Every ${mins / 1440}d (${job.currentCount}/${job.maxRepeats})`;
  if (mins >= 60 && mins % 60 === 0) return `Every ${mins / 60}h (${job.currentCount}/${job.maxRepeats})`;
  return `Every ${mins}m (${job.currentCount}/${job.maxRepeats})`;
}

export const RecipientHub = memo(function RecipientHub({
  jobs,
  onComposeForRecipient,
  onTogglePause,
  onToggleStopOnReply,
  onMarkReplied,
  onDelete,
  onRunNow,
}: RecipientHubProps) {
  const savedRecipients = useSyncExternalStore(
    RecipientDirectory.subscribe,
    RecipientDirectory.getAll,
  );
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedHistory, setExpandedHistory] = useState<Record<string, boolean>>({});
  const [pickerOpenKey, setPickerOpenKey] = useState<string | null>(null);
  const [modalDraft, setModalDraft] = useState<ContactModalDraft | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (!modalDraft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalDraft(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalDraft]);

  const cards = useMemo<UnifiedContactCard[]>(() => {
    const byId = new Map<string, UnifiedContactCard>();
    const handleLookup = new Map<string, string>(); // `${platform}:${normHandle}` -> cardKey

    // 1. Seed all permanently saved contacts (shown even with 0 active jobs)
    for (const saved of savedRecipients) {
      const cardKey = `saved:${saved.id}`;
      byId.set(cardKey, {
        key: cardKey,
        savedId: saved.id,
        name: saved.name,
        notes: saved.notes,
        platforms: { ...saved.platforms },
        upcomingJobs: [],
        historyLogs: [],
        totalDelivered: 0,
        nextDueTimestamp: null,
      });

      for (const p of PLATFORMS) {
        const h = saved.platforms[p];
        if (h) {
          handleLookup.set(`${p}:${normalizeRecipientHandle(h)}`, cardKey);
        }
      }
    }

    // 2. Attach all jobs (and surface any untagged/legacy job recipients automatically)
    for (const job of jobs) {
      const norm = normalizeRecipientHandle(job.recipient) || job.recipient.trim().toLowerCase();
      const lookupKey = `${job.platform}:${norm}`;
      let cardKey = handleLookup.get(lookupKey);

      if (!cardKey) {
        cardKey = `raw:${lookupKey}`;
        let rawCard = byId.get(cardKey);
        if (!rawCard) {
          rawCard = {
            key: cardKey,
            name: job.recipient.trim(),
            platforms: { [job.platform]: job.recipient.trim() },
            upcomingJobs: [],
            historyLogs: [],
            totalDelivered: 0,
            nextDueTimestamp: null,
          };
          byId.set(cardKey, rawCard);
          handleLookup.set(lookupKey, cardKey);
        }
      }

      const targetCard = byId.get(cardKey)!;
      targetCard.totalDelivered += job.currentCount;

      if (job.status !== 'COMPLETED') {
        targetCard.upcomingJobs.push(job);
        if (
          targetCard.nextDueTimestamp === null ||
          job.nextRunTimestamp < targetCard.nextDueTimestamp
        ) {
          targetCard.nextDueTimestamp = job.nextRunTimestamp;
        }
      }

      for (const log of job.logs) {
        targetCard.historyLogs.push(log);
      }
    }

    const list = Array.from(byId.values());
    for (const c of list) {
      c.upcomingJobs.sort((a, b) => a.nextRunTimestamp - b.nextRunTimestamp);
      c.historyLogs.sort((a, b) => b.timestamp - a.timestamp);
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? list.filter((c) => {
          const handlesText = PLATFORMS.map((p) => c.platforms[p] ?? '').join(' ');
          return `${c.name} ${c.notes ?? ''} ${handlesText}`.toLowerCase().includes(q);
        })
      : list;

    return filtered.sort((a, b) => {
      if (a.nextDueTimestamp !== null && b.nextDueTimestamp !== null) {
        return a.nextDueTimestamp - b.nextDueTimestamp;
      }
      if (a.nextDueTimestamp !== null) return -1;
      if (b.nextDueTimestamp !== null) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [savedRecipients, jobs, searchQuery]);

  const openAddModal = () => {
    setModalError(null);
    setModalDraft({
      name: '',
      notes: '',
      platforms: emptyPlatformRecord(),
    });
  };

  const openEditModal = (card: UnifiedContactCard) => {
    setModalError(null);
    setModalDraft({
      id: card.savedId,
      name: card.name,
      notes: card.notes ?? '',
      platforms: emptyPlatformRecord(card.platforms),
    });
  };

  const handleSaveContactModal = () => {
    if (!modalDraft) return;
    if (!modalDraft.name.trim()) {
      setModalError('Enter a contact name (e.g. A1, Alex)');
      return;
    }
    const hasAtLeastOneHandle = PLATFORMS.some((p) => modalDraft.platforms[p].trim().length > 0);
    if (!hasAtLeastOneHandle) {
      setModalError('Add at least one app handle or phone number');
      return;
    }

    for (const p of PLATFORMS) {
      const candidate = modalDraft.platforms[p].trim();
      if (!candidate) continue;
      const check = AdapterRegistry[p].validateRecipient(candidate);
      if (!check.valid) {
        setModalError(`${AdapterRegistry[p].displayName}: ${check.hint ?? 'Invalid handle'}`);
        return;
      }
    }

    const saved: SavedRecipient = RecipientDirectory.saveRecipient(
      {
        name: modalDraft.name,
        notes: modalDraft.notes,
        platforms: modalDraft.platforms,
      },
      modalDraft.id,
    );
    void saved;
    setModalDraft(null);
    setModalError(null);
  };

  return (
    <div ref={scopeRef} className="space-y-3.5">
      {/* Recipient Hub Toolbar: Search + "+ Add Contact" */}
      <div className="glass-neu-panel bg-glass shadow-neu flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="neu-inset shadow-neu-inset flex h-9 min-w-[220px] flex-1 items-center gap-2 px-3">
          <Search size={14} strokeWidth={1.5} className="shrink-0 text-fg-3" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter contacts by name (A1, A2), @handle, phone, or notes"
            className="w-full bg-transparent text-xs text-fg outline-none placeholder:text-fg-3"
          />
        </div>

        <div className="flex items-center gap-2.5">
          <span className="font-mono text-xs tabular-nums text-fg-3">
            {savedRecipients.length} saved · {cards.length} shown
          </span>
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              openAddModal();
            }}
            className="neu-btn neu-btn--primary h-9 gap-1.5 px-3.5 text-xs"
          >
            <UserPlus {...iconProps} />
            <span>+ Add contact</span>
          </button>
        </div>
      </div>

      {cards.length === 0 ? (
        <div className="glass-neu-panel bg-glass shadow-neu p-8 text-center">
          <p className="text-sm text-fg-2">No recipients match your filter</p>
          <p className="mt-1 text-xs text-fg-3">
            Click <strong className="font-medium text-fg-2">+ Add contact</strong> above or schedule a message in the Composer to auto-save recipients
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {cards.map((card) => {
            const linkedPlatforms = PLATFORMS.filter((p) => Boolean(card.platforms[p]));
            const primaryPlatform = linkedPlatforms[0] ?? 'whatsapp';
            const showHistory = Boolean(expandedHistory[card.key]);
            const showPicker = pickerOpenKey === card.key;

            return (
              <article
                key={card.key}
                className={`job-card-item glass-neu-panel bg-glass shadow-neu platform-${primaryPlatform} space-y-4 p-5`}
              >
                {/* Contact Header & Multi-App Handle Badges */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-3.5">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="neu-inset flex h-9 w-9 shrink-0 items-center justify-center">
                        <UserRound size={16} strokeWidth={1.5} className="text-fg-2" />
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-fg">{card.name}</span>
                          {!card.savedId && (
                            <span className="neu-keycap text-[10px] text-fg-3">Unsaved queue target</span>
                          )}
                          <span className="font-mono text-[11px] tabular-nums text-fg-3">
                            · {card.upcomingJobs.length} upcoming · {card.totalDelivered} delivered
                          </span>
                        </div>
                        {card.notes && <p className="text-xs text-fg-2">{card.notes}</p>}
                      </div>
                    </div>

                    {/* Linked Multi-App Badges (click any badge to compose on that app) */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {linkedPlatforms.map((p) => {
                        const handle = card.platforms[p]!;
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={(e) => {
                              bouncePress(e.currentTarget);
                              onComposeForRecipient(p, handle);
                            }}
                            title={`Compose ${AdapterRegistry[p].displayName} message to ${handle}`}
                            className={`neu-keycap platform-${p} cursor-pointer gap-1.5 px-2.5 py-1 transition-colors hover:text-fg`}
                          >
                            <span className="platform-dot" />
                            <span className="text-fg-2">{AdapterRegistry[p].displayName}</span>
                            <span className="font-mono text-fg">{handle}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Card Actions: History, Edit Contact, + New Message (with multi-app selector) */}
                  <div className="relative flex flex-wrap items-center gap-2">
                    {card.historyLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          setExpandedHistory((prev) => ({ ...prev, [card.key]: !prev[card.key] }));
                        }}
                        className={`neu-btn h-8 px-3 text-xs ${showHistory ? 'neu-btn--active' : 'text-fg-2'}`}
                      >
                        <History {...iconProps} />
                        <span>History ({card.historyLogs.length})</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        openEditModal(card);
                      }}
                      className="neu-btn h-8 gap-1.5 px-3 text-xs"
                    >
                      <Pencil size={13} strokeWidth={1.5} />
                      <span>{card.savedId ? 'Edit contact' : 'Save contact'}</span>
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          if (linkedPlatforms.length === 0) {
                            openEditModal(card);
                          } else if (linkedPlatforms.length === 1) {
                            const onlyP = linkedPlatforms[0]!;
                            onComposeForRecipient(onlyP, card.platforms[onlyP]!);
                          } else {
                            setPickerOpenKey((cur) => (cur === card.key ? null : card.key));
                          }
                        }}
                        className="neu-btn neu-btn--primary h-8 gap-1.5 px-3 text-xs"
                      >
                        <Plus {...iconProps} />
                        <span>New message</span>
                        {linkedPlatforms.length > 1 && <ChevronDown size={13} strokeWidth={1.5} />}
                      </button>

                      {showPicker && linkedPlatforms.length > 1 && (
                        <div className="glass-neu-panel bg-glass shadow-neu absolute right-0 z-30 mt-1.5 w-60 space-y-1 p-2">
                          <span className="block px-2 py-1 text-[11px] font-medium text-fg-3">
                            Choose app for {card.name}
                          </span>
                          {linkedPlatforms.map((p) => {
                            const handle = card.platforms[p]!;
                            return (
                              <button
                                key={p}
                                type="button"
                                onClick={() => {
                                  setPickerOpenKey(null);
                                  onComposeForRecipient(p, handle);
                                }}
                                className={`platform-${p} flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-fg transition-colors hover:bg-white/8`}
                              >
                                <span className="flex items-center gap-2">
                                  <span className="platform-dot" />
                                  <span>{AdapterRegistry[p].displayName}</span>
                                </span>
                                <span className="truncate font-mono text-[11px] text-fg-2">
                                  {handle}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Upcoming Due Messages Across All Linked Apps */}
                {card.upcomingJobs.length > 0 ? (
                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-fg-2">
                      Upcoming scheduled messages ({card.upcomingJobs.length})
                    </span>
                    <div className="space-y-2">
                      {card.upcomingJobs.map((job) => {
                        const nextSubjectResolved = job.subject
                          ? resolveTemplate(job.subject, {
                              recipient: card.name || job.recipient,
                              currentCount: job.currentCount,
                              sequenceVariables: job.sequenceVariables,
                              now: job.nextRunTimestamp,
                            })
                          : '';
                        const nextResolved = resolveTemplate(job.message, {
                          recipient: card.name || job.recipient,
                          currentCount: job.currentCount,
                          sequenceVariables: job.sequenceVariables,
                          now: job.nextRunTimestamp,
                        });
                        const pausedOrFailed = job.status === 'PAUSED' || job.status === 'FAILED';

                        return (
                          <div
                            key={job.id}
                            className={`neu-inset shadow-neu-inset platform-${job.platform} flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-fg-3">
                                <span className="inline-flex items-center gap-1.5 text-fg">
                                  <span className="platform-dot" />
                                  <span>{AdapterRegistry[job.platform].displayName}</span>
                                </span>
                                <span>·</span>
                                <span className="text-fg-2">{dateFmt.format(job.nextRunTimestamp)}</span>
                                <span>· {formatCadence(job)}</span>
                                {job.timeWindow?.enabled && (
                                  <span className="inline-flex items-center gap-1 text-accent-whatsapp">
                                    <Clock3 size={11} strokeWidth={1.5} />
                                    {pad(job.timeWindow.startHour)}:00–{pad(job.timeWindow.endHour)}:00
                                  </span>
                                )}
                                {onToggleStopOnReply && (
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={Boolean(job.stopOnReply)}
                                    onClick={(e) => {
                                      bouncePress(e.currentTarget);
                                      onToggleStopOnReply(job.id);
                                    }}
                                    className={`neu-keycap cursor-pointer gap-1 px-1.5 font-mono text-[10px] ${
                                      job.stopOnReply
                                        ? 'border-accent-whatsapp/40 text-accent-whatsapp'
                                        : 'text-fg-3 hover:text-fg-2'
                                    }`}
                                  >
                                    <MessageSquareOff size={10} strokeWidth={1.5} />
                                    <span>Stop on reply: {job.stopOnReply ? 'ON' : 'OFF'}</span>
                                  </button>
                                )}
                                {pausedOrFailed && (
                                  <span className="text-accent-tiktok-2">· {job.status}</span>
                                )}
                              </div>
                              {nextSubjectResolved && (
                                <p className="break-words font-mono text-[11px] text-fg-2">
                                  Subject: <span className="text-fg">{nextSubjectResolved}</span>
                                </p>
                              )}
                              <p className="break-words text-xs text-fg">{nextResolved}</p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {onMarkReplied && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    bouncePress(e.currentTarget);
                                    onMarkReplied(job.id);
                                  }}
                                  className="neu-btn h-8 gap-1 px-2 text-xs text-fg-2 hover:text-accent-whatsapp"
                                  title="Mark as Replied (Halt Sequence)"
                                  aria-label="Mark as replied and halt sequence"
                                >
                                  <MessageSquareReply size={13} strokeWidth={1.5} />
                                  <span>Mark replied</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={job.status === 'RUNNING'}
                                onClick={(e) => {
                                  bouncePress(e.currentTarget);
                                  onRunNow(job.id);
                                }}
                                className="neu-btn h-8 w-8 px-0"
                                title="Send next run immediately"
                                aria-label="Send next run immediately"
                              >
                                <Zap size={14} strokeWidth={1.5} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  bouncePress(e.currentTarget);
                                  onTogglePause(job.id);
                                }}
                                className="neu-btn h-8 w-8 px-0"
                                title={pausedOrFailed ? 'Resume schedule' : 'Pause schedule'}
                                aria-label={pausedOrFailed ? 'Resume schedule' : 'Pause schedule'}
                              >
                                {pausedOrFailed ? (
                                  <Play size={14} strokeWidth={1.5} />
                                ) : (
                                  <Pause size={14} strokeWidth={1.5} />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  bouncePress(e.currentTarget);
                                  onDelete(job.id);
                                }}
                                className="neu-btn h-8 w-8 px-0"
                                title="Delete schedule"
                                aria-label="Delete schedule"
                              >
                                <Trash2 size={14} strokeWidth={1.5} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-xs text-fg-3">
                    <Send size={12} strokeWidth={1.5} />
                    <span>
                      No active schedules due for <strong className="font-medium text-fg-2">{card.name}</strong> — click an app badge or <strong className="font-medium text-fg-2">+ New message</strong> to schedule one.
                    </span>
                  </p>
                )}

                {/* Collapsible Delivery History */}
                {showHistory && card.historyLogs.length > 0 && (
                  <div className="space-y-1.5 border-t border-hairline pt-3">
                    <span className="block text-xs font-medium text-fg-2">Delivery history</span>
                    <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                      {card.historyLogs.slice(0, 30).map((log) => (
                        <li
                          key={log.id}
                          className={`platform-${log.platform} flex flex-wrap items-center justify-between gap-2 rounded-lg bg-obsidian/45 px-3 py-1.5 font-mono text-[11px]`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                log.status === 'DELIVERED'
                                  ? 'bg-accent-whatsapp'
                                  : 'bg-accent-tiktok-2'
                              }`}
                            />
                            <span className="platform-dot" />
                            <span className="truncate text-fg-2">{log.detail}</span>
                          </span>
                          <span className="shrink-0 tabular-nums text-fg-3">
                            {dateFmt.format(log.timestamp)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Multi-App Contact Modal */}
      {modalDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={modalDraft.id ? 'Edit contact' : 'Add contact'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalDraft(null);
          }}
        >
          <div className="glass-neu-panel bg-glass shadow-neu w-full max-w-lg space-y-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3.5">
              <div>
                <h3 className="text-base font-medium text-fg">
                  {modalDraft.id ? 'Edit contact handles' : 'Add multi-app contact'}
                </h3>
                <p className="text-xs text-fg-2">
                  Link one person across WhatsApp, Instagram, Messenger, TikTok, X, and Gmail
                </p>
              </div>
              <button
                type="button"
                aria-label="Close contact editor"
                onClick={() => setModalDraft(null)}
                className="neu-btn h-8 w-8 px-0"
              >
                <X {...iconProps} />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs text-fg-2">
                  <span>Contact name</span>
                  <input
                    type="text"
                    value={modalDraft.name}
                    onChange={(e) => setModalDraft({ ...modalDraft, name: e.target.value })}
                    placeholder="e.g. A1, Alex Rivera"
                    className="neu-inset shadow-neu-inset h-9 w-full bg-transparent px-3 text-xs text-fg outline-none placeholder:text-fg-3"
                  />
                </label>

                <label className="space-y-1 text-xs text-fg-2">
                  <span>Notes (optional)</span>
                  <input
                    type="text"
                    value={modalDraft.notes}
                    onChange={(e) => setModalDraft({ ...modalDraft, notes: e.target.value })}
                    placeholder="e.g. VIP client · PST timezone"
                    className="neu-inset shadow-neu-inset h-9 w-full bg-transparent px-3 text-xs text-fg outline-none placeholder:text-fg-3"
                  />
                </label>
              </div>

              <div className="space-y-2 pt-1">
                <span className="block text-xs font-medium text-fg-2">Linked platform handles</span>
                {PLATFORMS.map((p) => (
                  <label
                    key={p}
                    className={`platform-${p} grid items-center gap-2 sm:grid-cols-[130px_1fr]`}
                  >
                    <span className="flex items-center gap-2 text-xs text-fg-2">
                      <span className="platform-dot" />
                      <span>{AdapterRegistry[p].displayName}</span>
                    </span>
                    <input
                      type="text"
                      value={modalDraft.platforms[p]}
                      onChange={(e) =>
                        setModalDraft({
                          ...modalDraft,
                          platforms: { ...modalDraft.platforms, [p]: e.target.value },
                        })
                      }
                      placeholder={AdapterRegistry[p].recipientPlaceholder}
                      spellCheck={false}
                      className="neu-inset shadow-neu-inset h-9 w-full bg-transparent px-3 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                    />
                  </label>
                ))}
              </div>

              {modalError && <p className="text-xs text-accent-tiktok-2">{modalError}</p>}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-hairline pt-3.5">
              {modalDraft.id ? (
                <button
                  type="button"
                  onClick={() => {
                    RecipientDirectory.deleteRecipient(modalDraft.id!);
                    setModalDraft(null);
                  }}
                  className="neu-btn h-9 gap-1.5 px-3 text-xs text-accent-tiktok-2"
                >
                  <Trash2 size={14} strokeWidth={1.5} />
                  <span>Delete contact</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalDraft(null)}
                  className="neu-btn h-9 px-3.5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveContactModal}
                  className="neu-btn neu-btn--primary h-9 gap-1.5 px-4 text-xs"
                >
                  <Check {...iconProps} />
                  <span>Save contact</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
