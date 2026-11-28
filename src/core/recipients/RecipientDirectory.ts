import type { PlatformType, SavedRecipient } from '../../types';

export type { SavedRecipient } from '../../types';

export const SAVED_RECIPIENTS_KEY = 'auto_messenger_saved_recipients_v1';

const ALL_PLATFORMS: readonly PlatformType[] = [
  'whatsapp',
  'instagram',
  'facebook',
  'tiktok',
  'x',
  'gmail',
  'youtube',
];

export const normalizeRecipientHandle = (raw: string): string => {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes('@') && !trimmed.startsWith('@')) {
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed.replace(/^@/, '').replace(/[\s().-]/g, '');
};

function cleanPlatformsMap(
  platforms: Partial<Record<PlatformType, string>> | undefined,
): Partial<Record<PlatformType, string>> {
  const out: Partial<Record<PlatformType, string>> = {};
  if (!platforms) return out;
  for (const p of ALL_PLATFORMS) {
    const val = platforms[p]?.trim();
    if (val) out[p] = val;
  }
  return out;
}

let cachedRaw: string | null = '__uninitialized__';
let cachedList: SavedRecipient[] = [];
const listeners = new Set<() => void>();

function syncFromStorage(): SavedRecipient[] {
  if (typeof localStorage === 'undefined') {
    if (cachedRaw === '__uninitialized__') {
      cachedRaw = null;
      cachedList = [];
    }
    return cachedList;
  }

  const raw = localStorage.getItem(SAVED_RECIPIENTS_KEY);
  if (raw === cachedRaw) return cachedList;

  cachedRaw = raw;
  if (!raw) {
    cachedList = [];
    return cachedList;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      cachedList = parsed
        .filter((item): item is SavedRecipient => Boolean(item && typeof item.id === 'string' && typeof item.name === 'string'))
        .map((item) => ({
          ...item,
          platforms: cleanPlatformsMap(item.platforms),
        }));
      return cachedList;
    }
  } catch {
    /* ignore malformed JSON and reset in-memory snapshot */
  }

  cachedList = [];
  return cachedList;
}

function persist(next: SavedRecipient[]): void {
  cachedList = next;
  if (typeof localStorage !== 'undefined') {
    const serialized = JSON.stringify(next);
    cachedRaw = serialized;
    localStorage.setItem(SAVED_RECIPIENTS_KEY, serialized);
  } else {
    cachedRaw = JSON.stringify(next);
  }
  listeners.forEach((fn) => fn());
}

function deriveDefaultName(rawRecipient: string): string {
  const trimmed = rawRecipient.trim();
  if (trimmed.startsWith('@') && trimmed.length > 1) return trimmed.slice(1);
  return trimmed;
}

export const RecipientDirectory = {
  getAll(): SavedRecipient[] {
    return syncFromStorage();
  },

  saveRecipient(
    recipient: Omit<SavedRecipient, 'id' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): SavedRecipient {
    const current = syncFromStorage();
    const now = Date.now();
    const trimmedName = recipient.name.trim() || 'Unnamed contact';
    const trimmedNotes = recipient.notes?.trim() || undefined;
    const cleanedPlatforms = cleanPlatformsMap(recipient.platforms);

    if (id) {
      const existingIdx = current.findIndex((r) => r.id === id);
      if (existingIdx !== -1) {
        const prev = current[existingIdx]!;
        const updated: SavedRecipient = {
          ...prev,
          name: trimmedName,
          notes: trimmedNotes,
          platforms: cleanedPlatforms,
          updatedAt: now,
        };
        const next = [...current];
        next[existingIdx] = updated;
        persist(next);
        return updated;
      }
    }

    const created: SavedRecipient = {
      id: id ?? crypto.randomUUID(),
      name: trimmedName,
      notes: trimmedNotes,
      platforms: cleanedPlatforms,
      createdAt: now,
      updatedAt: now,
    };
    persist([...current, created]);
    return created;
  },

  deleteRecipient(id: string): void {
    const current = syncFromStorage();
    const next = current.filter((r) => r.id !== id);
    if (next.length !== current.length) {
      persist(next);
    }
  },

  /**
   * Automatically captures or links `(platform, rawRecipient)` whenever a schedule is created
   * so every person texted is permanently available in the Recipient Directory.
   */
  autoCapture(platform: PlatformType, rawRecipient: string): SavedRecipient | null {
    const trimmed = rawRecipient.trim();
    const norm = normalizeRecipientHandle(trimmed);
    if (!norm) return null;

    const current = syncFromStorage();

    // 1. Exact platform + canonical handle match -> already saved
    const exactMatch = current.find((c) => {
      const existingHandle = c.platforms[platform];
      return existingHandle !== undefined && normalizeRecipientHandle(existingHandle) === norm;
    });
    if (exactMatch) return exactMatch;

    // 2. Contact whose display name or another platform handle matches canonical key -> link this platform
    const identityMatchIdx = current.findIndex((c) => {
      if (!c.platforms[platform] && normalizeRecipientHandle(c.name) === norm) return true;
      return ALL_PLATFORMS.some((p) => {
        const h = c.platforms[p];
        return h !== undefined && normalizeRecipientHandle(h) === norm && !c.platforms[platform];
      });
    });

    const now = Date.now();
    if (identityMatchIdx !== -1) {
      const target = current[identityMatchIdx]!;
      const linked: SavedRecipient = {
        ...target,
        platforms: { ...target.platforms, [platform]: trimmed },
        updatedAt: now,
      };
      const next = [...current];
      next[identityMatchIdx] = linked;
      persist(next);
      return linked;
    }

    // 3. Brand-new recipient -> add permanent directory entry
    const created: SavedRecipient = {
      id: crypto.randomUUID(),
      name: deriveDefaultName(trimmed),
      platforms: { [platform]: trimmed },
      createdAt: now,
      updatedAt: now,
    };
    persist([...current, created]);
    return created;
  },

  findByPlatformHandle(platform: PlatformType, rawRecipient: string): SavedRecipient | undefined {
    const norm = normalizeRecipientHandle(rawRecipient);
    if (!norm) return undefined;
    return syncFromStorage().find((c) => {
      const h = c.platforms[platform];
      return h !== undefined && normalizeRecipientHandle(h) === norm;
    });
  },

  reset(): void {
    persist([]);
  },

  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
