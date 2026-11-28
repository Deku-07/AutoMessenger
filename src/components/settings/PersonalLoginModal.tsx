import { Check, ExternalLink, RefreshCw, Smartphone, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LiveAdapterRegistry } from '../../core/adapters/PlatformAdapters';
import {
  buildPersonalOAuthUrl,
  buildQrMatrix,
  generatePkcePair,
  type PkcePair,
} from '../../core/auth/PersonalAuthService';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import type { PlatformCredentialsMap, PlatformType } from '../../types';

interface PersonalLoginModalProps {
  platform: PlatformType;
  currentCredentials: PlatformCredentialsMap[PlatformType];
  onConnected: (updated: PlatformCredentialsMap[PlatformType], suggestedLabel?: string) => void;
  onClose: () => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };

const PLATFORM_LOGIN_META: Record<
  PlatformType,
  { title: string; handleLabel: string; handlePlaceholder: string; tokenLabel: string }
> = {
  whatsapp: {
    title: 'Link personal WhatsApp via Web QR',
    handleLabel: 'Your personal WhatsApp number',
    handlePlaceholder: '+1 415 555 0142',
    tokenLabel: 'Local Web QR session',
  },
  instagram: {
    title: 'Connect personal Instagram account',
    handleLabel: 'Your Instagram @handle',
    handlePlaceholder: '@your.handle',
    tokenLabel: 'Web session token / OAuth token',
  },
  facebook: {
    title: 'Connect personal Facebook Messenger',
    handleLabel: 'Your profile or Messenger name',
    handlePlaceholder: 'Alex Rivera',
    tokenLabel: 'Personal OAuth access token',
  },
  tiktok: {
    title: 'Authorize personal TikTok profile',
    handleLabel: 'Your TikTok @handle',
    handlePlaceholder: '@creator.handle',
    tokenLabel: 'TikTok User OAuth token',
  },
  x: {
    title: 'Sign in with X (OAuth 2.0 PKCE)',
    handleLabel: 'Your X @handle',
    handlePlaceholder: '@yourhandle',
    tokenLabel: 'OAuth 2.0 PKCE user access token',
  },
  gmail: {
    title: 'Sign in with Google (Gmail OAuth 2.0)',
    handleLabel: 'Your Gmail address',
    handlePlaceholder: 'you@gmail.com',
    tokenLabel: 'Google OAuth 2.0 access token',
  },
  youtube: {
    title: 'Sign in with Google (YouTube Session)',
    handleLabel: 'Your YouTube @handle',
    handlePlaceholder: '@yourchannel',
    tokenLabel: 'YouTube OAuth 2.0 access token',
  },
};

export function PersonalLoginModal({
  platform,
  currentCredentials,
  onConnected,
  onClose,
}: PersonalLoginModalProps) {
  const meta = PLATFORM_LOGIN_META[platform];
  const qrBoxRef = useRef<SVGSVGElement | null>(null);

  const [qrNonce, setQrNonce] = useState(1);
  const [pkce, setPkce] = useState<PkcePair | null>(null);
  const [clientIdInput, setClientIdInput] = useState(() => {
    if (platform === 'x') return (currentCredentials as PlatformCredentialsMap['x']).oauthClientId || '';
    if (platform === 'tiktok') return (currentCredentials as PlatformCredentialsMap['tiktok']).clientKey || '';
    return '';
  });

  const [handleInput, setHandleInput] = useState(() => {
    if (platform === 'whatsapp') {
      return (currentCredentials as PlatformCredentialsMap['whatsapp']).qrSessionHandle || '+1 415 555 0199';
    }
    if (platform === 'instagram') {
      return (currentCredentials as PlatformCredentialsMap['instagram']).personalHandle || '';
    }
    if (platform === 'facebook') {
      return (currentCredentials as PlatformCredentialsMap['facebook']).personalName || '';
    }
    if (platform === 'tiktok') {
      return (currentCredentials as PlatformCredentialsMap['tiktok']).personalHandle || '';
    }
    if (platform === 'gmail') {
      const gm = currentCredentials as PlatformCredentialsMap['gmail'];
      return gm.personalEmail || gm.emailAddress || '';
    }
    if (platform === 'youtube') {
      const yt = currentCredentials as PlatformCredentialsMap['youtube'];
      return yt.personalHandle || yt.channelHandle || '';
    }
    return (currentCredentials as PlatformCredentialsMap['x']).personalHandle || '';
  });

  const [sessionToken, setSessionToken] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { scopeRef, createTimeline, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    const card = scope.querySelector('.js-personal-login');
    if (card) {
      tl.fromTo(card, { autoAlpha: 0, y: 14 }, { autoAlpha: 1, y: 0, duration: 0.25, ease: 'power2.out' });
    }
  });

  useEffect(() => {
    if (platform === 'whatsapp' && qrBoxRef.current) {
      createTimeline().fromTo(
        qrBoxRef.current,
        { autoAlpha: 0, scale: 0.94 },
        { autoAlpha: 1, scale: 1, duration: 0.28, ease: 'power2.out' },
      );
    }
  }, [platform, qrNonce, createTimeline]);

  useEffect(() => {
    if (platform !== 'whatsapp') {
      void generatePkcePair().then(setPkce);
    }
  }, [platform]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const qrMatrix = useMemo(
    () => buildQrMatrix(`wa-web-qr-${qrNonce}-${handleInput}`),
    [qrNonce, handleInput],
  );

  const handleLaunchBrowserOAuth = () => {
    if (platform === 'whatsapp' || !pkce) return;
    const redirectUri = `${window.location.origin}/oauth/callback`;
    const authUrl = buildPersonalOAuthUrl({
      platform,
      clientId: clientIdInput,
      redirectUri,
      pkce,
    });
    window.open(authUrl, '_blank', 'noopener,noreferrer,width=560,height=700');
  };

  const handleCompleteConnect = () => {
    const cleanHandle = handleInput.trim();
    if (!cleanHandle) {
      setError(`Enter ${meta.handleLabel.toLowerCase()} to identify this personal profile`);
      return;
    }

    const tokenValue = sessionToken.trim() || `personal_session_${crypto.randomUUID().slice(0, 12)}`;

    if (platform === 'whatsapp') {
      const base = currentCredentials as PlatformCredentialsMap['whatsapp'];
      onConnected(
        {
          ...base,
          authMode: 'WEB_QR',
          qrSessionActive: true,
          qrSessionHandle: cleanHandle,
          qrPairedAt: Date.now(),
        },
        `Personal (${cleanHandle})`,
      );
      return;
    }

    if (platform === 'instagram') {
      const normalized = cleanHandle.startsWith('@') ? cleanHandle : `@${cleanHandle}`;
      const base = currentCredentials as PlatformCredentialsMap['instagram'];
      onConnected(
        {
          ...base,
          authMode: 'PERSONAL_SESSION',
          personalHandle: normalized,
          sessionToken: tokenValue,
        },
        normalized,
      );
      return;
    }

    if (platform === 'facebook') {
      const base = currentCredentials as PlatformCredentialsMap['facebook'];
      onConnected(
        {
          ...base,
          authMode: 'PERSONAL_OAUTH',
          personalName: cleanHandle,
          userAccessToken: tokenValue,
        },
        cleanHandle,
      );
      return;
    }

    if (platform === 'tiktok') {
      const normalized = cleanHandle.startsWith('@') ? cleanHandle : `@${cleanHandle}`;
      const base = currentCredentials as PlatformCredentialsMap['tiktok'];
      onConnected(
        {
          ...base,
          authMode: 'USER_OAUTH',
          personalHandle: normalized,
          userOAuthToken: tokenValue,
          ...(clientIdInput.trim() && { clientKey: clientIdInput.trim() }),
        },
        normalized,
      );
      return;
    }

    if (platform === 'gmail') {
      const base = currentCredentials as PlatformCredentialsMap['gmail'];
      onConnected(
        {
          ...base,
          authMode: 'WEB_SESSION',
          personalEmail: cleanHandle,
          sessionToken: tokenValue,
        },
        cleanHandle,
      );
      return;
    }

    if (platform === 'youtube') {
      const normalizedYt = cleanHandle.startsWith('@') ? cleanHandle : `@${cleanHandle}`;
      const base = currentCredentials as PlatformCredentialsMap['youtube'];
      onConnected(
        {
          ...base,
          authMode: 'WEB_SESSION',
          personalHandle: normalizedYt,
          sessionToken: tokenValue,
        },
        normalizedYt,
      );
      return;
    }

    const normalized = cleanHandle.startsWith('@') ? cleanHandle : `@${cleanHandle}`;
    const base = currentCredentials as PlatformCredentialsMap['x'];
    onConnected(
      {
        ...base,
        authMode: 'OAUTH2_PKCE',
        personalHandle: normalized,
        pkceAccessToken: tokenValue,
        ...(clientIdInput.trim() && { oauthClientId: clientIdInput.trim() }),
      },
      normalized,
    );
  };

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`js-personal-login glass-neu-panel bg-glass shadow-neu platform-${platform} w-full max-w-md space-y-4 p-5 sm:p-6`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="platform-dot" />
              <h3 className="text-sm font-medium text-fg">{meta.title}</h3>
            </div>
            <p className="text-xs text-fg-3">
              Send messages directly from your personal {LiveAdapterRegistry[platform].displayName} identity
            </p>
          </div>
          <button
            type="button"
            aria-label="Close personal login"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn h-8 w-8 shrink-0 px-0"
          >
            <X {...iconProps} />
          </button>
        </div>

        {platform === 'whatsapp' ? (
          <div className="space-y-4">
            <div className="neu-inset shadow-neu-inset flex flex-col items-center gap-3 p-4">
              <div className="rounded-xl bg-white p-3 shadow-md">
                <svg
                  ref={qrBoxRef}
                  viewBox="0 0 21 21"
                  className="h-36 w-36"
                  shapeRendering="crispEdges"
                  aria-label="WhatsApp Web pairing QR code"
                >
                  {qrMatrix.map((row, y) =>
                    row.map((dark, x) =>
                      dark ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#0c1017" /> : null,
                    ),
                  )}
                </svg>
              </div>

              <div className="flex items-center gap-3 text-xs text-fg-2">
                <span className="flex items-center gap-1.5">
                  <Smartphone size={14} strokeWidth={1.5} />
                  <span>Open WhatsApp → Linked devices → Scan</span>
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    setQrNonce((n) => n + 1);
                  }}
                  className="neu-keycap cursor-pointer gap-1 px-2 hover:text-fg"
                >
                  <RefreshCw size={11} strokeWidth={1.5} />
                  <span>Refresh QR</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-wa-phone" className="block text-xs font-medium text-fg-2">
                {meta.handleLabel}
              </label>
              <input
                id="personal-wa-phone"
                type="text"
                value={handleInput}
                onChange={(e) => {
                  setHandleInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={meta.handlePlaceholder}
                className="neu-inset shadow-neu-inset h-10 w-full px-3.5 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="neu-inset shadow-neu-inset space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-fg">Browser OAuth 2.0 / PKCE</span>
                {pkce && (
                  <span className="font-mono text-[10px] text-fg-3">
                    S256 · {pkce.challenge.slice(0, 10)}…
                  </span>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={clientIdInput}
                  onChange={(e) => setClientIdInput(e.target.value)}
                  placeholder="Optional OAuth Client ID"
                  className="neu-inset h-9 flex-1 bg-transparent px-3 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    handleLaunchBrowserOAuth();
                  }}
                  className="neu-btn h-9 shrink-0 px-3 text-xs"
                >
                  <ExternalLink size={14} strokeWidth={1.5} />
                  <span>Authorize</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-handle-input" className="block text-xs font-medium text-fg-2">
                {meta.handleLabel}
              </label>
              <input
                id="personal-handle-input"
                type="text"
                value={handleInput}
                onChange={(e) => {
                  setHandleInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={meta.handlePlaceholder}
                className="neu-inset shadow-neu-inset h-10 w-full px-3.5 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-token-input" className="block text-xs font-medium text-fg-2">
                {meta.tokenLabel} (optional for local web session)
              </label>
              <input
                id="personal-token-input"
                type="password"
                value={sessionToken}
                onChange={(e) => setSessionToken(e.target.value)}
                placeholder="Paste OAuth code / sessionid or leave blank for local bridge"
                className="neu-inset shadow-neu-inset h-10 w-full px-3.5 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
              />
            </div>
          </div>
        )}

        {error && <p className="text-xs text-accent-tiktok-2">{error}</p>}

        <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3.5">
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn h-9 px-3.5 text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              handleCompleteConnect();
            }}
            className="neu-btn neu-btn--primary h-9 px-4 text-xs"
          >
            <Check {...iconProps} />
            <span>{platform === 'whatsapp' ? 'Confirm QR paired' : 'Connect personal account'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
