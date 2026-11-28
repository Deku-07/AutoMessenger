import {
  Activity,
  Check,
  Download,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  Plus,
  Power,
  QrCode,
  ShieldCheck,
  Star,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  LiveAdapterRegistry,
  PLATFORMS,
  getEngineMode,
  isDemoMode,
  setDemoMode,
  subscribeDemoMode,
} from '../../core/adapters/PlatformAdapters';
import { isChimeEnabled, playDeliveryChime, subscribeChime, toggleChime } from '../../core/audio/SoundEffects';
import { isLaunchOnStartup, setLaunchOnStartup, subscribeDesktopPrefs } from '../../core/desktop/DesktopPrefs';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { validateGatewayUrl, validateProxyUrl } from '../../core/network/ProxyGateway';
import { BackupManager, type RestoreMode } from '../../core/security/BackupManager';
import { VaultStorage, defaultPlatformCredentials } from '../../core/security/VaultStorage';
import { DispatchModeSelector } from '../composer/DispatchModeSelector';
import { PersonalLoginModal } from './PersonalLoginModal';
import { WebSessionManager } from './WebSessionManager';
import type {
  AIProviderType,
  AssistantSettings,
  ConnectionVerifyResult,
  ConnectionVerifyStatus,
  PlatformAccount,
  PlatformCredentialsMap,
  PlatformProxyConfig,
  PlatformType,
  ProxySettingsMap,
  VaultCredentials,
} from '../../types';

interface CredentialsVaultProps {
  onClose: () => void;
  initialPlatform?: PlatformType;
}

const iconProps = { size: 16, strokeWidth: 1.5 };

const STATUS_STYLE: Record<ConnectionVerifyStatus, { dot: string; label: string }> = {
  CONNECTED: { dot: 'bg-accent-whatsapp', label: 'CONNECTED' },
  INVALID_TOKEN: { dot: 'bg-accent-tiktok-2', label: 'INVALID_TOKEN' },
  MOCK_ACTIVE: { dot: 'bg-accent-instagram-2', label: 'MOCK_ACTIVE' },
};

interface SecretFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  secret?: boolean;
  onChange: (next: string) => void;
}

function VaultField({ id, label, value, placeholder, secret = false, onChange }: SecretFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-fg-2">
        {label}
      </label>
      <div className="neu-inset shadow-neu-inset flex h-10 items-center gap-2 px-3.5">
        <input
          id={id}
          type={secret && !visible ? 'password' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className="w-full bg-transparent font-mono text-xs text-fg outline-none placeholder:text-fg-3"
        />
        {secret && (
          <button
            type="button"
            aria-label={visible ? 'Hide value' : 'Reveal value'}
            onClick={() => setVisible((v) => !v)}
            className="text-fg-3 transition-colors hover:text-fg"
          >
            {visible ? <EyeOff {...iconProps} /> : <Eye {...iconProps} />}
          </button>
        )}
      </div>
    </div>
  );
}

export function CredentialsVault({ onClose, initialPlatform = 'whatsapp' }: CredentialsVaultProps) {
  const chimeOn = useSyncExternalStore(subscribeChime, isChimeEnabled);
  const autostart = useSyncExternalStore(subscribeDesktopPrefs, isLaunchOnStartup);
  const engineMode = useSyncExternalStore(subscribeDemoMode, getEngineMode);
  const locked = useSyncExternalStore(VaultStorage.subscribe, VaultStorage.isLocked);
  const encrypted = useSyncExternalStore(VaultStorage.subscribe, VaultStorage.isEncrypted);

  const [tab, setTab] = useState<PlatformType>(initialPlatform);
  const [draft, setDraft] = useState<VaultCredentials>(VaultStorage.getAll);
  const [proxyDraft, setProxyDraft] = useState<ProxySettingsMap>(VaultStorage.getAllProxyConfigs);
  const [assistant, setAssistant] = useState<AssistantSettings>(VaultStorage.getAssistantSettings);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<PlatformType, string>>(() => {
    const all = VaultStorage.getAll();
    return {
      whatsapp: all.whatsapp[0]?.id ?? '',
      instagram: all.instagram[0]?.id ?? '',
      facebook: all.facebook[0]?.id ?? '',
      tiktok: all.tiktok[0]?.id ?? '',
      x: all.x[0]?.id ?? '',
      gmail: all.gmail[0]?.id ?? '',
      youtube: all.youtube[0]?.id ?? '',
    };
  });
  const [passphrase, setPassphrase] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [verifyByAccount, setVerifyByAccount] = useState<Record<string, ConnectionVerifyResult>>({});
  const [backupPass, setBackupPass] = useState('');
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [personalLoginOpen, setPersonalLoginOpen] = useState(false);
  const backupFileRef = useRef<HTMLInputElement | null>(null);

  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    const panel = scope.querySelector('.js-vault-drawer');
    if (panel) {
      tl.fromTo(panel, { autoAlpha: 0, x: 28 }, { autoAlpha: 1, x: 0, duration: 0.28, ease: 'power2.out' });
    }
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const accounts = draft[tab];
  const activeAccount =
    accounts.find((a) => a.id === selectedIds[tab]) ??
    accounts.find((a) => a.isDefault) ??
    accounts[0]!;

  function updateActiveCredentials<K extends PlatformType>(
    platform: K,
    updater: (prev: PlatformCredentialsMap[K]) => PlatformCredentialsMap[K],
  ) {
    setDraft((prev) => ({
      ...prev,
      [platform]: prev[platform].map((acc) =>
        acc.id === activeAccount.id ? { ...acc, credentials: updater(acc.credentials as PlatformCredentialsMap[K]) } : acc,
      ) as VaultCredentials[K],
    }));
  }

  function updateActiveMeta(patch: { label?: string; isDefault?: boolean }) {
    setDraft((prev) => {
      const list = prev[tab].map((acc) => {
        if (acc.id !== activeAccount.id) {
          return patch.isDefault ? { ...acc, isDefault: false } : acc;
        }
        return { ...acc, ...patch };
      });
      return { ...prev, [tab]: list };
    });
  }

  function handleAddProfile() {
    const nextIndex = accounts.length + 1;
    const newAcc: PlatformAccount<PlatformCredentialsMap[typeof tab]> = {
      id: crypto.randomUUID(),
      label: `Account #${nextIndex}`,
      isDefault: false,
      credentials: defaultPlatformCredentials(tab),
    };
    setDraft((prev) => ({
      ...prev,
      [tab]: [...prev[tab], newAcc] as VaultCredentials[typeof tab],
    }));
    setSelectedIds((prev) => ({ ...prev, [tab]: newAcc.id }));
  }

  function handleRemoveProfile() {
    const remaining = accounts.filter((a) => a.id !== activeAccount.id);
    if (remaining.length === 0) {
      const fresh: PlatformAccount<PlatformCredentialsMap[typeof tab]> = {
        id: crypto.randomUUID(),
        label: 'Primary account',
        isDefault: true,
        credentials: defaultPlatformCredentials(tab),
      };
      setDraft((prev) => ({ ...prev, [tab]: [fresh] as VaultCredentials[typeof tab] }));
      setSelectedIds((prev) => ({ ...prev, [tab]: fresh.id }));
      return;
    }
    if (!remaining.some((a) => a.isDefault)) remaining[0]!.isDefault = true;
    setDraft((prev) => ({ ...prev, [tab]: remaining as VaultCredentials[typeof tab] }));
    setSelectedIds((prev) => ({ ...prev, [tab]: remaining[0]!.id }));
  }

  const currentConn = LiveAdapterRegistry[tab].getConnectionState(activeAccount.id);
  const activeStatus: ConnectionVerifyResult = verifyByAccount[activeAccount.id] ?? {
    status: isDemoMode() ? 'MOCK_ACTIVE' : currentConn.status,
    handle: `${activeAccount.label} · ${currentConn.handle}`,
    detail: isDemoMode()
      ? 'Demo mode active · test connection to switch live'
      : currentConn.status === 'MOCK_ACTIVE'
        ? 'No API key on this profile · fallback [SIMULATED - NO API KEY]'
        : 'Profile credentials configured',
  };
  const pill = STATUS_STYLE[activeStatus.status];

  const handleSave = async () => {
    await VaultStorage.save(draft);
    await VaultStorage.saveProxyConfigs(proxyDraft);
    await VaultStorage.updateAssistantSettings(assistant);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    try {
      await VaultStorage.save(draft);
      await VaultStorage.saveProxyConfigs(proxyDraft);
      if (isDemoMode()) setDemoMode(false);
      const res = await LiveAdapterRegistry[tab].testConnection(activeAccount.id);
      setVerifyByAccount((prev) => ({ ...prev, [activeAccount.id]: res }));
    } finally {
      setTesting(false);
    }
  };

  const handleUnlock = async () => {
    const ok = await VaultStorage.unlock(passphrase);
    if (!ok) {
      setUnlockError('Incorrect master passphrase');
      return;
    }
    setUnlockError(null);
    setPassphrase('');
    const unlocked = VaultStorage.getAll();
    setDraft(unlocked);
    setSelectedIds({
      whatsapp: unlocked.whatsapp[0]?.id ?? '',
      instagram: unlocked.instagram[0]?.id ?? '',
      facebook: unlocked.facebook[0]?.id ?? '',
      tiktok: unlocked.tiktok[0]?.id ?? '',
      x: unlocked.x[0]?.id ?? '',
      gmail: unlocked.gmail[0]?.id ?? '',
      youtube: unlocked.youtube[0]?.id ?? '',
    });
  };

  const handleApplyPassphrase = async () => {
    await VaultStorage.save(draft);
    await VaultStorage.setPassphrase(passphrase || null);
    setPassphrase('');
  };

  const handleExportBackup = async () => {
    try {
      await VaultStorage.save(draft);
      const content = await BackupManager.createEncryptedBackup(backupPass);
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auto-messenger-${new Date().toISOString().slice(0, 10)}.automsg`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupNotice('Encrypted .automsg backup exported');
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = await BackupManager.restoreEncryptedBackup(text, backupPass, restoreMode);
      const nextVault = VaultStorage.getAll();
      setDraft(nextVault);
      setBackupNotice(`Restored ${res.jobsCount} jobs and ${res.accountsCount} profiles (${restoreMode})`);
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const waCreds = (activeAccount.credentials as PlatformCredentialsMap['whatsapp']);
  const igCreds = (activeAccount.credentials as PlatformCredentialsMap['instagram']);
  const fbCreds = (activeAccount.credentials as PlatformCredentialsMap['facebook']);
  const ttCreds = (activeAccount.credentials as PlatformCredentialsMap['tiktok']);
  const xCreds = (activeAccount.credentials as PlatformCredentialsMap['x']);
  const gmCreds = (activeAccount.credentials as PlatformCredentialsMap['gmail']);
  const ytCreds = (activeAccount.credentials as PlatformCredentialsMap['youtube']);

  const activeProxy = proxyDraft[tab];
  const proxyUrlCheck = validateProxyUrl(activeProxy.proxyUrl);
  const gatewayUrlCheck = validateGatewayUrl(activeProxy.customGatewayUrl);
  const updateActiveProxy = (patch: Partial<PlatformProxyConfig>) =>
    setProxyDraft((prev) => ({ ...prev, [tab]: { ...prev[tab], ...patch } }));

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="Credentials vault"
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="js-vault-drawer glass-neu-panel bg-glass shadow-neu flex h-full w-full max-w-2xl flex-col justify-between overflow-y-auto rounded-none border-y-0 border-r-0 p-6 sm:rounded-l-[20px]">
        <div className="space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
            <div className="space-y-0.5">
              <h2 className="text-base font-medium text-fg">Multi-account credentials vault</h2>
              <p className="text-xs text-fg-2">
                Add unlimited sender profiles per platform · pin a profile or round-robin rotate across all accounts
              </p>
            </div>
            <button
              type="button"
              aria-label="Close vault"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onClose();
              }}
              className="neu-btn h-8 w-8 shrink-0 px-0"
            >
              <X {...iconProps} />
            </button>
          </div>

          {/* Security & Chime Strip */}
          <div className="neu-inset shadow-neu-inset space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-xs font-medium text-fg">
                <ShieldCheck {...iconProps} className="text-fg-2" />
                <span>
                  Vault · {encrypted ? 'AES-256-GCM encrypted' : 'Local obfuscated'}
                  {VaultStorage.isNativeKeychainReady() ? ' · Tauri runtime' : ''}
                </span>
              </span>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autostart}
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    void setLaunchOnStartup(!autostart);
                  }}
                  className={`neu-btn h-8 px-3 text-xs ${autostart ? 'neu-btn--active' : 'text-fg-2'}`}
                  title="Launch minimized in system tray on Windows login"
                >
                  <Power {...iconProps} />
                  <span>Startup: {autostart ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    toggleChime();
                    if (!chimeOn) setTimeout(playDeliveryChime, 40);
                  }}
                  className={`neu-btn h-8 px-3 text-xs ${chimeOn ? 'neu-btn--active' : 'text-fg-2'}`}
                >
                  {chimeOn ? <Volume2 {...iconProps} /> : <VolumeX {...iconProps} />}
                  <span>{chimeOn ? 'Chime on' : 'Chime muted'}</span>
                </button>
              </div>
            </div>

            {locked ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter master passphrase to unlock"
                    className="neu-inset h-9 w-full px-3 font-mono text-xs text-fg outline-none"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      void handleUnlock();
                    }}
                    className="neu-btn neu-btn--primary h-9 shrink-0 px-3 text-xs"
                  >
                    <Unlock {...iconProps} />
                    <span>Unlock</span>
                  </button>
                </div>
                {unlockError && <p className="text-xs text-accent-tiktok-2">{unlockError}</p>}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound {...iconProps} className="shrink-0 text-fg-3" />
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder={encrypted ? 'New passphrase (leave blank to clear)' : 'Optional master passphrase'}
                  className="h-8 flex-1 bg-transparent font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    void handleApplyPassphrase();
                  }}
                  className="neu-btn h-8 px-3 text-xs"
                >
                  <span>{passphrase.trim() ? 'Encrypt' : encrypted ? 'Clear lock' : 'Set lock'}</span>
                </button>
                {encrypted && (
                  <button
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      VaultStorage.lockSession();
                    }}
                    className="neu-btn h-8 px-2.5 text-xs"
                    title="Lock session now"
                  >
                    <Lock {...iconProps} />
                  </button>
                )}
              </div>
            )}
          </div>

          {!locked && (
            <>
              <DispatchModeSelector />

              {engineMode === 'EMBEDDED_WEB' && <WebSessionManager embedded />}

              {/* Platform Tabs with Profile Counts */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-fg-2">
                  Developer API profiles, geo-proxy & backups
                </span>
                <div role="tablist" aria-label="Platform credentials" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {PLATFORMS.map((p) => {
                    const active = p === tab;
                    const count = draft[p].length;
                    return (
                      <button
                        key={p}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          setTab(p);
                        }}
                        className={`neu-btn platform-${p} h-9 px-2.5 text-xs ${active ? 'neu-btn--active' : 'text-fg-2'}`}
                      >
                        <span className="platform-dot" />
                        <span className="truncate">{LiveAdapterRegistry[p].displayName}</span>
                        <span className="font-mono text-[11px] text-fg-3 tabular-nums">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multi-Account Profile Strip */}
              <div className={`platform-${tab} space-y-4`}>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-fg-2">
                      Sender profiles ({accounts.length})
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          setPersonalLoginOpen(true);
                        }}
                        className="neu-btn h-8 px-3 text-xs"
                      >
                        <UserCheck {...iconProps} />
                        <span>
                          {tab === 'whatsapp'
                            ? 'Pair personal QR'
                            : `Connect personal ${LiveAdapterRegistry[tab].displayName}`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          handleAddProfile();
                        }}
                        className="neu-btn h-8 px-3 text-xs"
                      >
                        <Plus {...iconProps} />
                        <span>Add account</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {accounts.map((acc) => {
                      const selected = acc.id === activeAccount.id;
                      const ver = verifyByAccount[acc.id];
                      const dotClass = ver
                        ? STATUS_STYLE[ver.status].dot
                        : 'bg-fg-3';
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={(e) => {
                            bouncePress(e.currentTarget);
                            setSelectedIds((prev) => ({ ...prev, [tab]: acc.id }));
                          }}
                          className={`neu-btn h-8 px-3 text-xs ${selected ? 'neu-btn--active' : 'text-fg-2'}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                          <span className="max-w-[150px] truncate">{acc.label}</span>
                          {acc.isDefault && <span className="font-mono text-[10px] text-fg-3">default</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Active Profile Label + Default / Delete Controls */}
                <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                  <VaultField
                    id="profile-label"
                    label="Account label"
                    value={activeAccount.label}
                    placeholder="e.g. Main Business, Support #2, Outreach Bot"
                    onChange={(v) => updateActiveMeta({ label: v })}
                  />
                  <button
                    type="button"
                    disabled={activeAccount.isDefault}
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      updateActiveMeta({ isDefault: true });
                    }}
                    className="neu-btn h-10 px-3 text-xs"
                    title="Set as default account for this platform"
                  >
                    <Star {...iconProps} />
                    <span>{activeAccount.isDefault ? 'Default' : 'Set default'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      handleRemoveProfile();
                    }}
                    className="neu-btn h-10 px-3 text-xs"
                    title="Delete this account profile"
                  >
                    <Trash2 {...iconProps} />
                  </button>
                </div>

                {/* Per-Platform Credentials Fields */}
                {tab === 'whatsapp' && (
                  <>
                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-fg-2">Connection transport</span>
                      <div className="grid grid-cols-2 gap-2">
                        {(['CLOUD_API', 'WEB_QR'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={(e) => {
                              bouncePress(e.currentTarget);
                              updateActiveCredentials('whatsapp', (c) => ({ ...c, authMode: mode }));
                            }}
                            className={`neu-btn h-9 text-xs ${
                              waCreds.authMode === mode ? 'neu-btn--active' : 'text-fg-2'
                            }`}
                          >
                            {mode === 'CLOUD_API' ? 'WhatsApp Cloud API' : 'WhatsApp Web QR session'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {waCreds.authMode === 'CLOUD_API' ? (
                      <>
                        <VaultField
                          id="wa-phone-id"
                          label="Phone Number ID"
                          value={waCreds.phoneNumberId}
                          placeholder="e.g. 109482716503912"
                          onChange={(v) => updateActiveCredentials('whatsapp', (c) => ({ ...c, phoneNumberId: v }))}
                        />
                        <VaultField
                          id="wa-token"
                          label="Permanent Cloud API Token"
                          value={waCreds.accessToken}
                          placeholder="EAAGm0PX4ZCps..."
                          secret
                          onChange={(v) => updateActiveCredentials('whatsapp', (c) => ({ ...c, accessToken: v }))}
                        />
                      </>
                    ) : (
                      <div className="neu-inset shadow-neu-inset space-y-3 p-4">
                        <div className="flex items-center justify-between gap-4">
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-2 text-xs font-medium text-fg">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  waCreds.qrSessionActive ? 'bg-accent-whatsapp' : 'bg-fg-3'
                                }`}
                              />
                              <span>{waCreds.qrSessionActive ? 'Local Web QR paired' : 'QR session unpaired'}</span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                bouncePress(e.currentTarget);
                                updateActiveCredentials('whatsapp', (c) => ({
                                  ...c,
                                  qrSessionActive: !c.qrSessionActive,
                                }));
                              }}
                              className="neu-btn mt-1 h-8 px-3 text-xs"
                            >
                              {waCreds.qrSessionActive ? 'Disconnect session' : 'Pair local QR session'}
                            </button>
                          </div>
                          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-hairline bg-obsidian">
                            <QrCode size={44} strokeWidth={1.4} className="text-fg-2" />
                          </div>
                        </div>
                        <VaultField
                          id="wa-qr-handle"
                          label="Paired phone label"
                          value={waCreds.qrSessionHandle}
                          placeholder="+1 415 555 0199"
                          onChange={(v) => updateActiveCredentials('whatsapp', (c) => ({ ...c, qrSessionHandle: v }))}
                        />
                      </div>
                    )}
                  </>
                )}

                {tab === 'instagram' && (
                  <>
                    <VaultField
                      id="ig-account-id"
                      label="Instagram Business / Creator Account ID"
                      value={igCreds.accountId}
                      placeholder="e.g. 17841405822304914"
                      onChange={(v) => updateActiveCredentials('instagram', (c) => ({ ...c, accountId: v }))}
                    />
                    <VaultField
                      id="ig-token"
                      label="Meta Graph API Token"
                      value={igCreds.accessToken}
                      placeholder="EAA..."
                      secret
                      onChange={(v) => updateActiveCredentials('instagram', (c) => ({ ...c, accessToken: v }))}
                    />
                  </>
                )}

                {tab === 'facebook' && (
                  <>
                    <VaultField
                      id="fb-page-id"
                      label="Facebook Page ID"
                      value={fbCreds.pageId}
                      placeholder="e.g. 104928173645102"
                      onChange={(v) => updateActiveCredentials('facebook', (c) => ({ ...c, pageId: v }))}
                    />
                    <VaultField
                      id="fb-token"
                      label="Meta Page Access Token"
                      value={fbCreds.pageAccessToken}
                      placeholder="EAAG..."
                      secret
                      onChange={(v) => updateActiveCredentials('facebook', (c) => ({ ...c, pageAccessToken: v }))}
                    />
                  </>
                )}

                {tab === 'tiktok' && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <VaultField
                        id="tt-key"
                        label="Client Key"
                        value={ttCreds.clientKey}
                        placeholder="aw8x9..."
                        onChange={(v) => updateActiveCredentials('tiktok', (c) => ({ ...c, clientKey: v }))}
                      />
                      <VaultField
                        id="tt-secret"
                        label="Client Secret"
                        value={ttCreds.clientSecret}
                        placeholder="Client secret"
                        secret
                        onChange={(v) => updateActiveCredentials('tiktok', (c) => ({ ...c, clientSecret: v }))}
                      />
                    </div>
                    <VaultField
                      id="tt-token"
                      label="Access Token"
                      value={ttCreds.accessToken}
                      placeholder="act.example..."
                      secret
                      onChange={(v) => updateActiveCredentials('tiktok', (c) => ({ ...c, accessToken: v }))}
                    />
                    <VaultField
                      id="tt-webhook"
                      label="Direct Post / Webhook URL (optional)"
                      value={ttCreds.webhookUrl}
                      placeholder="https://open.tiktokapis.com/v2/business/message/send/"
                      onChange={(v) => updateActiveCredentials('tiktok', (c) => ({ ...c, webhookUrl: v }))}
                    />
                  </>
                )}

                {tab === 'x' && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <VaultField
                        id="x-api-key"
                        label="API Key"
                        value={xCreds.apiKey}
                        placeholder="Consumer key"
                        onChange={(v) => updateActiveCredentials('x', (c) => ({ ...c, apiKey: v }))}
                      />
                      <VaultField
                        id="x-api-secret"
                        label="API Secret"
                        value={xCreds.apiSecret}
                        placeholder="Consumer secret"
                        secret
                        onChange={(v) => updateActiveCredentials('x', (c) => ({ ...c, apiSecret: v }))}
                      />
                    </div>
                    <VaultField
                      id="x-bearer"
                      label="Bearer / OAuth 2.0 User Access Token"
                      value={xCreds.bearerToken}
                      placeholder="AAAA..."
                      secret
                      onChange={(v) => updateActiveCredentials('x', (c) => ({ ...c, bearerToken: v }))}
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <VaultField
                        id="x-client-id"
                        label="OAuth 2.0 Client ID"
                        value={xCreds.oauthClientId}
                        placeholder="Client ID"
                        onChange={(v) => updateActiveCredentials('x', (c) => ({ ...c, oauthClientId: v }))}
                      />
                      <VaultField
                        id="x-client-secret"
                        label="OAuth 2.0 Client Secret"
                        value={xCreds.oauthClientSecret}
                        placeholder="Client secret"
                        secret
                        onChange={(v) => updateActiveCredentials('x', (c) => ({ ...c, oauthClientSecret: v }))}
                      />
                    </div>
                  </>
                )}

                {tab === 'gmail' && (
                  <>
                    <VaultField
                      id="gmail-email"
                      label="Sender Email Address"
                      value={gmCreds.emailAddress}
                      placeholder="you@gmail.com"
                      onChange={(v) => updateActiveCredentials('gmail', (c) => ({ ...c, emailAddress: v }))}
                    />
                    <VaultField
                      id="gmail-token"
                      label="Gmail API OAuth 2.0 Access Token"
                      value={gmCreds.accessToken}
                      placeholder="ya29.a0AfH6SM..."
                      secret
                      onChange={(v) => updateActiveCredentials('gmail', (c) => ({ ...c, accessToken: v }))}
                    />
                  </>
                )}

                {tab === 'youtube' && (
                  <>
                    <VaultField
                      id="yt-handle"
                      label="YouTube Channel Handle"
                      value={ytCreds.channelHandle}
                      placeholder="@yourchannel"
                      onChange={(v) => updateActiveCredentials('youtube', (c) => ({ ...c, channelHandle: v }))}
                    />
                    <VaultField
                      id="yt-token"
                      label="YouTube Data API v3 OAuth Token"
                      value={ytCreds.accessToken}
                      placeholder="ya29.a0AfH6SM..."
                      secret
                      onChange={(v) => updateActiveCredentials('youtube', (c) => ({ ...c, accessToken: v }))}
                    />
                  </>
                )}

                {/* Geo-Proxy & Custom API Gateway Relay */}
                <div className="neu-inset shadow-neu-inset space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-medium text-fg">
                      <Globe size={14} strokeWidth={1.5} className="text-fg-2" />
                      <span>Geo-proxy & gateway relay ({LiveAdapterRegistry[tab].displayName})</span>
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={activeProxy.enabled}
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          updateActiveProxy({ enabled: !activeProxy.enabled });
                        }}
                        className={`neu-keycap cursor-pointer px-2 ${
                          activeProxy.enabled ? 'border-accent-whatsapp/40 text-fg' : 'text-fg-3'
                        }`}
                      >
                        {activeProxy.enabled ? 'Relay ON' : 'Direct'}
                      </button>

                      {activeProxy.enabled && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={activeProxy.fallbackToDirect}
                          onClick={(e) => {
                            bouncePress(e.currentTarget);
                            updateActiveProxy({ fallbackToDirect: !activeProxy.fallbackToDirect });
                          }}
                          className={`neu-keycap cursor-pointer px-2 ${
                            activeProxy.fallbackToDirect ? 'text-fg' : 'text-fg-3'
                          }`}
                          title="Automatically fall back to direct upstream connection when host VPN is active"
                        >
                          {activeProxy.fallbackToDirect ? 'VPN fallback: ON' : 'VPN fallback: OFF'}
                        </button>
                      )}
                    </div>
                  </div>

                  {activeProxy.enabled && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <VaultField
                          id={`${tab}-proxy-url`}
                          label="SOCKS5 / HTTP Proxy URL"
                          value={activeProxy.proxyUrl}
                          placeholder="socks5://user:pass@127.0.0.1:1080"
                          onChange={(v) => updateActiveProxy({ proxyUrl: v })}
                        />
                        {!proxyUrlCheck.valid && proxyUrlCheck.hint && (
                          <p className="text-[11px] text-accent-tiktok-2">{proxyUrlCheck.hint}</p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <VaultField
                          id={`${tab}-gateway-url`}
                          label="Custom API Gateway (Worker Relay)"
                          value={activeProxy.customGatewayUrl}
                          placeholder="https://tiktok-relay.yourname.workers.dev"
                          onChange={(v) => updateActiveProxy({ customGatewayUrl: v })}
                        />
                        {!gatewayUrlCheck.valid && gatewayUrlCheck.hint && (
                          <p className="text-[11px] text-accent-tiktok-2">{gatewayUrlCheck.hint}</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Per-Profile Status Pill */}
                <div className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${pill.dot}`} />
                    <span className="font-mono text-xs font-medium text-fg">{pill.label}</span>
                    <span className="font-mono text-xs text-fg-2">· {activeStatus.handle}</span>
                  </div>
                  <span className="text-xs text-fg-3">{activeStatus.detail}</span>
                </div>

                {/* Encrypted Cross-Device Backup & Restore (.automsg) */}
                <div className="neu-inset shadow-neu-inset space-y-2.5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-fg">
                      Encrypted backup & restore (<span className="font-mono">.automsg</span>)
                    </span>
                    <div className="flex items-center gap-1">
                      {(['merge', 'overwrite'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setRestoreMode(m)}
                          className={`neu-keycap cursor-pointer px-2 ${
                            restoreMode === m ? 'text-fg' : 'text-fg-3'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={backupPass}
                      onChange={(e) => setBackupPass(e.target.value)}
                      placeholder="Backup encryption passphrase"
                      className="neu-inset h-8 min-w-[160px] flex-1 bg-transparent px-3 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        void handleExportBackup();
                      }}
                      className="neu-btn h-8 px-3 text-xs"
                    >
                      <Download size={14} strokeWidth={1.5} />
                      <span>Export</span>
                    </button>
                    <input
                      ref={backupFileRef}
                      type="file"
                      accept=".automsg,application/json"
                      className="hidden"
                      onChange={(e) => void handleRestoreFile(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        backupFileRef.current?.click();
                      }}
                      className="neu-btn h-8 px-3 text-xs"
                    >
                      <Upload size={14} strokeWidth={1.5} />
                      <span>Restore</span>
                    </button>
                  </div>

                  {backupNotice && <p className="font-mono text-[11px] text-fg-2">{backupNotice}</p>}
                </div>

                {/* AI Co-Pilot & Local REST API (:3088) */}
                <div className="neu-inset shadow-neu-inset space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-fg">AI Co-pilot & Local REST API</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          ['LOCAL_HEURISTIC', 'Heuristic'],
                          ['GEMINI', 'Gemini'],
                          ['OPENAI', 'OpenAI'],
                        ] as [AIProviderType, string][]
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setAssistant((a) => ({ ...a, provider: id }))}
                          className={`neu-keycap cursor-pointer px-2 ${
                            assistant.provider === id ? 'text-fg' : 'text-fg-3'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {assistant.provider === 'GEMINI' && (
                    <VaultField
                      id="ai-gemini-key"
                      label="Gemini API Key (gemini-2.5-flash)"
                      value={assistant.geminiApiKey}
                      placeholder="AIzaSy..."
                      secret
                      onChange={(v) => setAssistant((a) => ({ ...a, geminiApiKey: v }))}
                    />
                  )}

                  {assistant.provider === 'OPENAI' && (
                    <VaultField
                      id="ai-openai-key"
                      label="OpenAI API Key (gpt-4o-mini)"
                      value={assistant.openaiApiKey}
                      placeholder="sk-..."
                      secret
                      onChange={(v) => setAssistant((a) => ({ ...a, openaiApiKey: v }))}
                    />
                  )}

                  <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                    <VaultField
                      id="local-api-token"
                      label="Local REST API Bearer Token (127.0.0.1:3088)"
                      value={assistant.localApiToken}
                      placeholder="automsg_local_dev_token"
                      secret
                      onChange={(v) => setAssistant((a) => ({ ...a, localApiToken: v }))}
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        const cmd = `curl -X POST http://127.0.0.1:${assistant.localApiPort}/api/v1/jobs/schedule -H "Authorization: Bearer ${assistant.localApiToken}" -H "Content-Type: application/json" -d "{\\"platform\\":\\"${tab}\\",\\"recipient\\":\\"${LiveAdapterRegistry[tab].recipientPlaceholder}\\",\\"message\\":\\"Hello from API\\"}"`;
                        void navigator.clipboard?.writeText(cmd);
                        setCopiedCurl(true);
                        setTimeout(() => setCopiedCurl(false), 1800);
                      }}
                      className="neu-btn h-10 px-3 text-xs"
                    >
                      <span>{copiedCurl ? 'Copied curl' : 'Copy curl'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {!locked && (
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-hairline pt-4">
            <button
              type="button"
              disabled={testing}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                void handleTestConnection();
              }}
              className="neu-btn h-10 px-4 text-xs"
            >
              <Activity {...iconProps} />
              <span>{testing ? 'Testing...' : 'Test connection'}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                void handleSave();
              }}
              className="neu-btn neu-btn--primary h-10 px-5 text-xs"
            >
              <Check {...iconProps} />
              <span>{savedNotice ? 'Saved' : 'Save all profiles'}</span>
            </button>
          </div>
        )}
      </div>

      {personalLoginOpen && (
        <PersonalLoginModal
          platform={tab}
          currentCredentials={activeAccount.credentials as PlatformCredentialsMap[typeof tab]}
          onConnected={(updated, suggestedLabel) => {
            const nextDraft: VaultCredentials = {
              ...draft,
              [tab]: draft[tab].map((acc) =>
                acc.id === activeAccount.id
                  ? {
                      ...acc,
                      label:
                        acc.label === 'Primary account' && suggestedLabel
                          ? suggestedLabel
                          : acc.label,
                      credentials: updated,
                    }
                  : acc,
              ) as VaultCredentials[typeof tab],
            };
            setDraft(nextDraft);
            void VaultStorage.save(nextDraft);
            if (isDemoMode()) setDemoMode(false);
            setVerifyByAccount((prev) => ({
              ...prev,
              [activeAccount.id]: {
                status: 'CONNECTED',
                handle: suggestedLabel ?? activeAccount.label,
                detail: 'Personal account session connected',
              },
            }));
            setPersonalLoginOpen(false);
          }}
          onClose={() => setPersonalLoginOpen(false)}
        />
      )}
    </div>
  );
}
