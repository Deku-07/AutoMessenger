import {
  BarChart3,
  CircleAlert,
  ExternalLink,
  Globe,
  ListTodo,
  Palette,
  Radio,
  Send,
  Settings,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AnalyticsDashboard } from './components/analytics/AnalyticsDashboard';
import { DispatchModeSelector } from './components/composer/DispatchModeSelector';
import { MessageInput } from './components/composer/MessageInput';
import { PlatformSelector } from './components/composer/PlatformSelector';
import { RecipientField, type BulkStaggerRange } from './components/composer/RecipientField';
import { SequenceVariableBuilder } from './components/composer/SequenceVariableBuilder';
import { BatchImportModal } from './components/queue/BatchImportModal';
import { QueueMonitor, type QueueViewMode } from './components/queue/QueueMonitor';
import { DripStepBuilder } from './components/scheduler/DripStepBuilder';
import { TimingControls, type TimingValue } from './components/scheduler/TimingControls';
import { CredentialsVault } from './components/settings/CredentialsVault';
import { ThemeCustomizerModal } from './components/settings/ThemeCustomizerModal';
import { WebSessionManager } from './components/settings/WebSessionManager';
import { ChannelWatcherHub } from './components/watchers/ChannelWatcherHub';
import {
  AdapterRegistry,
  getEngineMode,
  isDemoMode,
  setDemoMode,
  subscribeDemoMode,
} from './core/adapters/PlatformAdapters';
import { BrowserBridge } from './core/adapters/web/BrowserBridge';
import { isChimeEnabled, playDeliveryChime, subscribeChime, toggleChime } from './core/audio/SoundEffects';
import { useGSAPAnimation } from './core/hooks/useGSAPAnimation';
import { useScheduler } from './core/hooks/useScheduler';
import { compileDripSequence } from './core/scheduler/DripSequenceEngine';
import { buildBulkRecipientDrafts, parseRecipientList } from './core/templates/BatchParser';
import { ThemeEngine } from './core/theme/ThemeEngine';
import { ChannelWatcherStore } from './core/watchers/YouTubeRssEngine';
import {
  ROTATE_ALL_ACCOUNTS,
  type DripStepDraft,
  type PlatformType,
  type SequenceVariable,
} from './types';

const iconProps = { size: 16, strokeWidth: 1.5 };

const defaultTiming = (): TimingValue => ({
  mode: 'SPECIFIC_TIME',
  targetTimestamp: new Date(2026, 11, 26, 0, 0, 0).getTime(),
  intervalMinutes: 0,
  maxRepeats: 1,
  jitterPercent: 0,
  timeWindow: { enabled: false, startHour: 13, endHour: 15 },
});

export default function App() {
  const {
    jobs,
    activeStats,
    addJob,
    addBatchJobs,
    togglePauseJob,
    toggleStopOnReplyJob,
    markJobReplied,
    pauseAllJobs,
    resumeAllJobs,
    clearCompletedJobs,
    deleteJob,
    runJobImmediately,
    simulateReply,
    resetDemoJobs,
    exportLogs,
  } = useScheduler();
  const demoMode = useSyncExternalStore(subscribeDemoMode, isDemoMode);
  const engineMode = useSyncExternalStore(subscribeDemoMode, getEngineMode);
  const bridgeToasts = useSyncExternalStore(BrowserBridge.subscribeToasts, BrowserBridge.getToasts);
  const chimeOn = useSyncExternalStore(subscribeChime, isChimeEnabled);
  const activeTheme = useSyncExternalStore(ThemeEngine.subscribe, ThemeEngine.getTheme);
  const watchers = useSyncExternalStore(ChannelWatcherStore.subscribe, ChannelWatcherStore.getAll);
  const activeWatchersCount = watchers.filter((w) => w.enabled).length;
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLElement>();
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const [mobilePane, setMobilePane] = useState<'compose' | 'queue'>('compose');
  const [queueViewMode, setQueueViewMode] = useState<QueueViewMode>('list');
  const [platform, setPlatform] = useState<PlatformType>('whatsapp');
  const [accountId, setAccountId] = useState<string>('');
  const [recipient, setRecipient] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [staggerRange, setStaggerRange] = useState<BulkStaggerRange>({ minSec: 15, maxSec: 45 });
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sequenceVariables, setSequenceVariables] = useState<SequenceVariable[]>([]);
  const [stopOnReply, setStopOnReply] = useState(true);
  const [followUpSteps, setFollowUpSteps] = useState<DripStepDraft[]>([]);
  const [timing, setTiming] = useState<TimingValue>(defaultTiming);
  const [error, setError] = useState<string | null>(null);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [webSessionsOpen, setWebSessionsOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [themesOpen, setThemesOpen] = useState(false);
  const [watchersOpen, setWatchersOpen] = useState(false);

  const handleComposeForRecipient = useCallback(
    (targetPlatform: PlatformType, targetRecipient: string) => {
      setPlatform(targetPlatform);
      setBulkMode(false);
      setRecipient(targetRecipient);
      setError(null);
      setMobilePane('compose');
      requestAnimationFrame(() => {
        document.getElementById('message-input')?.focus();
      });
    },
    [],
  );

  const handleOpenBatchImport = useCallback(() => setBatchOpen(true), []);

  const bulkParsed = useMemo(
    () => (bulkMode ? parseRecipientList(recipient, platform) : { valid: [], invalid: [] }),
    [bulkMode, recipient, platform],
  );

  const extraBulkInHour = useMemo(() => {
    if (!bulkMode || bulkParsed.valid.length === 0) return 0;
    const avgGapMs = ((staggerRange.minSec + staggerRange.maxSec) / 2) * 1000;
    const maxInWindow = Math.floor(3_600_000 / Math.max(1000, avgGapMs)) + 1;
    return Math.min(bulkParsed.valid.length, maxInWindow);
  }, [bulkMode, bulkParsed.valid.length, staggerRange]);

  const submitJob = () => {
    bouncePress(submitBtnRef.current);
    try {
      const hasDrip = followUpSteps.some((s) => s.message.trim().length > 0);
      const emailSubject = platform === 'gmail' && subject.trim() ? subject.trim() : undefined;

      if (hasDrip) {
        const targets = bulkMode ? bulkParsed.valid : [recipient.trim()];
        if (targets.length === 0 || !targets[0]) {
          throw new Error(bulkParsed.invalid[0]?.hint ?? 'Enter at least one valid recipient');
        }
        if (!message.trim()) {
          throw new Error('Step 1 message is empty');
        }
        const dripDrafts = compileDripSequence({
          platform,
          recipients: targets,
          accountId: accountId || undefined,
          subject: emailSubject,
          initialMessage: message,
          initialTimestamp: timing.targetTimestamp,
          stopOnReply,
          jitterPercent: timing.jitterPercent,
          timeWindow: timing.timeWindow,
          sequenceVariables: sequenceVariables.length > 0 ? sequenceVariables : undefined,
          followUpSteps,
          staggerMinSec: staggerRange.minSec,
          staggerMaxSec: staggerRange.maxSec,
        });
        addBatchJobs(dripDrafts);
        if (bulkMode) setRecipient('');
        setSubject('');
        setMessage('');
        setFollowUpSteps([]);
        setError(null);
        setMobilePane('queue');
        return;
      }

      if (bulkMode) {
        if (bulkParsed.valid.length === 0) {
          throw new Error(bulkParsed.invalid[0]?.hint ?? 'Enter at least one valid recipient');
        }
        if (!message.trim()) {
          throw new Error('Message is empty');
        }
        const drafts = buildBulkRecipientDrafts({
          recipients: bulkParsed.valid,
          subjectTemplate: emailSubject,
          messageTemplate: message,
          platform,
          accountId: accountId || undefined,
          baseTimestamp: timing.targetTimestamp,
          minDelaySec: staggerRange.minSec,
          maxDelaySec: staggerRange.maxSec,
          jitterPercent: timing.jitterPercent,
          timeWindow: timing.timeWindow,
          sequenceVariables: sequenceVariables.length > 0 ? sequenceVariables : undefined,
          stopOnReply,
        });
        addBatchJobs(drafts);
        setRecipient('');
        setSubject('');
        setMessage('');
        setError(null);
        setMobilePane('queue');
        return;
      }

      addJob({
        platform,
        accountId: accountId || undefined,
        recipient,
        subject: emailSubject,
        message,
        mode: timing.mode,
        targetTimestamp: timing.targetTimestamp,
        intervalMinutes: timing.intervalMinutes,
        maxRepeats: timing.maxRepeats,
        jitterPercent: timing.jitterPercent,
        timeWindow: timing.timeWindow,
        sequenceVariables: sequenceVariables.length > 0 ? sequenceVariables : undefined,
        stopOnReply,
      });
      setSubject('');
      setMessage('');
      setError(null);
      setMobilePane('queue');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const previewRecipient = bulkMode ? (bulkParsed.valid[0] ?? '@contact') : recipient;
  const activeCount = activeStats.total - activeStats.COMPLETED;

  return (
    <main
      ref={scopeRef}
      className="mx-auto max-w-[1440px] space-y-5 px-3.5 pt-5 pb-24 sm:space-y-6 sm:px-6 sm:pt-8 lg:pb-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="text-lg font-medium text-fg sm:text-xl">Auto Messenger</h1>
          <p className="text-xs text-fg-2 sm:text-sm">
            Multi-account scheduled dispatch across WhatsApp, Instagram, Facebook, TikTok, X, Gmail and YouTube
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={demoMode}
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setDemoMode(!demoMode);
            }}
            className={`neu-btn h-9 gap-2 px-3 text-xs ${demoMode ? 'neu-btn--active' : ''}`}
          >
            <span className={`h-2 w-2 rounded-full ${demoMode ? 'bg-accent-whatsapp' : 'bg-accent-facebook'}`} />
            <span>Demo</span>
            <span className="hidden font-mono text-fg-3 sm:inline">
              {demoMode
                ? 'MockAdapter'
                : engineMode === 'EMBEDDED_WEB'
                  ? 'Embedded Web'
                  : engineMode === 'DEEP_LINK'
                    ? 'Deep Link'
                    : 'Developer API'}
            </span>
          </button>

          <button
            type="button"
            aria-label="Open personal web sessions"
            title="Personal web sessions (zero API keys)"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setWebSessionsOpen(true);
            }}
            className="neu-btn h-9 gap-2 px-3 text-xs"
          >
            <Globe {...iconProps} />
            <span className="hidden sm:inline">Web sessions</span>
          </button>

          <button
            type="button"
            aria-label="Open YouTube channel watchers"
            title="YouTube video-drop auto-commenter"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setWatchersOpen(true);
            }}
            className={`neu-btn platform-youtube h-9 gap-2 px-3 text-xs ${
              activeWatchersCount > 0 ? 'neu-btn--active' : ''
            }`}
          >
            <Radio {...iconProps} className={activeWatchersCount > 0 ? 'platform-ink' : ''} />
            <span className="hidden sm:inline">Watchers</span>
            {activeWatchersCount > 0 && (
              <span className="neu-keycap font-mono text-[10px] tabular-nums">
                {activeWatchersCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={chimeOn}
            aria-label={chimeOn ? 'Mute delivery chime' : 'Enable delivery chime'}
            title={chimeOn ? 'Delivery chime ON' : 'Delivery chime OFF'}
            onClick={(e) => {
              bouncePress(e.currentTarget);
              toggleChime();
              if (!chimeOn) setTimeout(playDeliveryChime, 40);
            }}
            className={`neu-btn h-9 gap-2 px-3 text-xs ${chimeOn ? 'neu-btn--active' : 'text-fg-2'}`}
          >
            {chimeOn ? <Volume2 {...iconProps} /> : <VolumeX {...iconProps} />}
            <span className="hidden sm:inline">{chimeOn ? 'Chime ON' : 'Chime OFF'}</span>
          </button>

          <button
            type="button"
            aria-label="Open theme customizer"
            title="Themes, dual-tone & liquid glass"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setThemesOpen(true);
            }}
            className={`neu-btn hidden h-9 gap-2 px-3 text-xs sm:inline-flex ${
              activeTheme.style === 'liquid-glass' ? 'theme-secondary-glow' : ''
            }`}
          >
            <Palette {...iconProps} />
            <span>Themes</span>
            <span
              className="h-2.5 w-2.5 rounded-full border border-white/25"
              style={{
                background: activeTheme.prismatic
                  ? activeTheme.gradient
                  : `linear-gradient(135deg, ${activeTheme.accent} 50%, ${activeTheme.secondaryAccent ?? activeTheme.accent} 50%)`,
              }}
            />
          </button>

          <button
            type="button"
            aria-label="Open recipient directory"
            title="Manage schedules by recipient"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setQueueViewMode((m) => (m === 'recipients' ? 'list' : 'recipients'));
              setMobilePane('queue');
            }}
            className={`neu-btn hidden h-9 gap-2 px-3 text-xs sm:inline-flex ${
              queueViewMode === 'recipients' ? 'neu-btn--active' : ''
            }`}
          >
            <Users {...iconProps} />
            <span>Recipients</span>
          </button>

          <button
            type="button"
            aria-label="Open analytics dashboard"
            title="Analytics & account health"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setAnalyticsOpen(true);
            }}
            className="neu-btn hidden h-9 gap-2 px-3 text-xs sm:inline-flex"
          >
            <BarChart3 {...iconProps} />
            <span>Analytics</span>
          </button>

          <button
            type="button"
            aria-label="Open credentials vault"
            title="Credentials vault"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setVaultOpen(true);
            }}
            className="neu-btn h-9 gap-2 px-3 text-xs"
          >
            <Settings {...iconProps} />
            <span>Vault</span>
          </button>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[440px_minmax(0,1fr)] lg:items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitJob();
          }}
          className={`${
            mobilePane === 'compose' ? 'block' : 'hidden'
          } glass-neu-panel bg-glass shadow-neu platform-${platform} space-y-5 p-4 sm:p-6 lg:sticky lg:top-8 lg:block`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
            <h2 className="text-base font-medium text-fg">Compose schedule</h2>
            <span className="flex items-center gap-2 text-xs text-fg-2">
              <span className="platform-dot" />
              <span>{AdapterRegistry[platform].displayName}</span>
            </span>
          </div>

          <DispatchModeSelector />

          <PlatformSelector
            value={platform}
            accountId={accountId}
            onChange={(next) => {
              setPlatform(next);
              if (accountId !== ROTATE_ALL_ACCOUNTS) setAccountId('');
              setError(null);
            }}
            onAccountChange={setAccountId}
            onOpenVault={() => setVaultOpen(true)}
            onOpenWebSessions={() => setWebSessionsOpen(true)}
            demoMode={demoMode}
          />

          <RecipientField
            platform={platform}
            value={recipient}
            bulkMode={bulkMode}
            staggerRange={staggerRange}
            onChange={(next) => {
              setRecipient(next);
              if (error) setError(null);
            }}
            onBulkModeChange={setBulkMode}
            onStaggerRangeChange={setStaggerRange}
          />

          <MessageInput
            value={message}
            subject={subject}
            platform={platform}
            recipientPreview={previewRecipient}
            sequenceVariables={sequenceVariables}
            stopOnReply={stopOnReply}
            onChange={(next) => {
              setMessage(next);
              if (error) setError(null);
            }}
            onSubjectChange={(next) => {
              setSubject(next);
              if (error) setError(null);
            }}
            onStopOnReplyChange={setStopOnReply}
            onSubmitShortcut={submitJob}
          />

          <SequenceVariableBuilder
            variables={sequenceVariables}
            messageTemplate={platform === 'gmail' && subject.trim() ? `${subject} — ${message}` : message}
            recipientPreview={previewRecipient}
            onChange={setSequenceVariables}
            onInsertToken={(tok) =>
              setMessage((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${tok}`.slice(0, 1000))
            }
          />

          <DripStepBuilder steps={followUpSteps} onChange={setFollowUpSteps} />

          <TimingControls
            platform={platform}
            accountId={accountId || undefined}
            extraBulkInHour={extraBulkInHour}
            existingJobs={jobs}
            value={timing}
            onChange={setTiming}
          />

          {error && (
            <p role="alert" className="flex items-center gap-2 text-xs text-accent-tiktok-2">
              <CircleAlert {...iconProps} className="shrink-0" />
              <span>{error}</span>
            </p>
          )}

          <button ref={submitBtnRef} type="submit" className="neu-btn neu-btn--primary h-11 w-full sm:h-10">
            <Send {...iconProps} />
            <span className="tabular-nums">
              {followUpSteps.length > 0
                ? bulkMode && bulkParsed.valid.length > 0
                  ? `Schedule ${bulkParsed.valid.length} × ${followUpSteps.length + 1}-step sequence`
                  : `Schedule ${followUpSteps.length + 1}-step sequence`
                : bulkMode && bulkParsed.valid.length > 0
                  ? `Schedule ${bulkParsed.valid.length} recipients`
                  : 'Schedule'}
            </span>
          </button>
        </form>

        <div className={`${mobilePane === 'queue' ? 'block' : 'hidden'} lg:block`}>
          <QueueMonitor
            jobs={jobs}
            stats={activeStats}
            viewMode={queueViewMode}
            onViewModeChange={setQueueViewMode}
            onComposeForRecipient={handleComposeForRecipient}
            onTogglePause={togglePauseJob}
            onToggleStopOnReply={toggleStopOnReplyJob}
            onMarkReplied={markJobReplied}
            onPauseAll={pauseAllJobs}
            onResumeAll={resumeAllJobs}
            onClearCompleted={clearCompletedJobs}
            onDelete={deleteJob}
            onRunNow={runJobImmediately}
            onSimulateReply={simulateReply}
            onResetDemo={resetDemoJobs}
            onExportLogs={exportLogs}
            onOpenBatchImport={handleOpenBatchImport}
          />
        </div>
      </div>

      {/* Touch-Friendly Mobile Bottom Navigation Bar (360px–428px viewports) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-obsidian/92 px-2 py-1.5 backdrop-blur-lg lg:hidden"
        style={{ paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto grid max-w-md grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setMobilePane('compose');
            }}
            className={`neu-btn h-11 flex-col gap-0.5 px-1 text-[11px] ${
              mobilePane === 'compose' ? 'neu-btn--active' : 'text-fg-2'
            }`}
          >
            <Send size={15} strokeWidth={1.5} />
            <span>Compose</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setMobilePane('queue');
            }}
            className={`neu-btn h-11 flex-col gap-0.5 px-1 text-[11px] ${
              mobilePane === 'queue' ? 'neu-btn--active' : 'text-fg-2'
            }`}
          >
            <ListTodo size={15} strokeWidth={1.5} />
            <span className="font-mono tabular-nums">Queue ({activeCount})</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setAnalyticsOpen(true);
            }}
            className="neu-btn h-11 flex-col gap-0.5 px-1 text-[11px] text-fg-2"
          >
            <BarChart3 size={15} strokeWidth={1.5} />
            <span>Analytics</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              setThemesOpen(true);
            }}
            className="neu-btn h-11 flex-col gap-0.5 px-1 text-[11px] text-fg-2"
          >
            <Palette size={15} strokeWidth={1.5} />
            <span>Themes</span>
          </button>
        </div>
      </nav>

      {bridgeToasts.length > 0 && (
        <aside
          aria-live="polite"
          aria-label="Browser dispatch helper"
          className="fixed right-4 bottom-20 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-4"
        >
          {bridgeToasts.map((toast) => (
            <div
              key={toast.id}
              className={`glass-neu-panel bg-glass shadow-neu platform-${toast.platform} space-y-2 p-3.5`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-fg">
                    <span className="platform-dot" />
                    <span>
                      {toast.copiedToClipboard
                        ? `Copied to clipboard · ${toast.recipient}`
                        : `Chat link ready · ${toast.recipient}`}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-2">
                    To enable 100% hands-free background sending without clicking Send, run the desktop app.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => BrowserBridge.dismissToast(toast.id)}
                  className="text-fg-3 transition-colors hover:text-fg"
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              </div>

              <div className="flex items-center justify-end gap-2">
                <a
                  href={toast.deepLinkUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="neu-btn neu-btn--primary h-7 gap-1.5 px-2.5 text-xs"
                >
                  <ExternalLink size={13} strokeWidth={1.5} />
                  <span>Open chat</span>
                </a>
              </div>
            </div>
          ))}
        </aside>
      )}

      {vaultOpen && <CredentialsVault onClose={() => setVaultOpen(false)} initialPlatform={platform} />}
      {webSessionsOpen && <WebSessionManager onClose={() => setWebSessionsOpen(false)} />}
      {watchersOpen && (
        <ChannelWatcherHub
          jobs={jobs}
          onRunNow={runJobImmediately}
          onDeleteJob={deleteJob}
          onClose={() => setWatchersOpen(false)}
        />
      )}
      {themesOpen && <ThemeCustomizerModal onClose={() => setThemesOpen(false)} />}
      {analyticsOpen && (
        <AnalyticsDashboard jobs={jobs} onClose={() => setAnalyticsOpen(false)} />
      )}
      {batchOpen && (
        <BatchImportModal
          initialPlatform={platform}
          initialAccountId={accountId || ROTATE_ALL_ACCOUNTS}
          existingJobs={jobs}
          onImport={addBatchJobs}
          onClose={() => setBatchOpen(false)}
        />
      )}
    </main>
  );
}
