import { isChimeEnabled, setChimeEnabled } from '../audio/SoundEffects.ts';
import { isLaunchOnStartup, setLaunchOnStartup } from '../desktop/DesktopPrefs.ts';
import { scheduler } from '../scheduler/SchedulerEngine.ts';
import { VaultStorage } from './VaultStorage.ts';
import type {
  AssistantSettings,
  PlatformAccount,
  ProxySettingsMap,
  ScheduledJob,
  VaultCredentials,
} from '../../types';

function mergeList<T>(base: PlatformAccount<T>[], incoming: PlatformAccount<T>[] = []): PlatformAccount<T>[] {
  const existingIds = new Set(base.map((a) => a.id));
  const extra = incoming.filter((a) => !existingIds.has(a.id)).map((a) => ({ ...a, isDefault: false }));
  return [...base, ...extra];
}

const BACKUP_MAGIC = 'AUTOMSG_BACKUP_V1';
const KDF_ITERATIONS = 120_000;

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  jobs: ScheduledJob[];
  vault: VaultCredentials;
  assistant?: AssistantSettings;
  proxies?: ProxySettingsMap;
  settings: {
    chimeEnabled: boolean;
    launchOnStartup: boolean;
  };
}

export interface EncryptedBackupEnvelope {
  magic: typeof BACKUP_MAGIC;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string;
  iv: string;
  ciphertext: string;
}

export type RestoreMode = 'merge' | 'overwrite';

const toB64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

const fromB64 = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function deriveBackupKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations = KDF_ITERATIONS) {
  const clean = passphrase.trim();
  if (!clean) throw new Error('Passphrase is required to encrypt or decrypt backups');
  const raw = new TextEncoder().encode(clean);
  const material = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypts arbitrary backup payload into a portable `.automsg` JSON string. */
export async function encryptBackupPayload(payload: BackupPayload, passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveBackupKey(passphrase, salt);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const envelope: EncryptedBackupEnvelope = {
    magic: BACKUP_MAGIC,
    kdf: 'PBKDF2-SHA256',
    iterations: KDF_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: toB64(salt),
    iv: toB64(iv),
    ciphertext: toB64(new Uint8Array(cipher)),
  };
  return JSON.stringify(envelope, null, 2);
}

/** Decrypts and validates an encrypted `.automsg` JSON string. */
export async function decryptBackupPayload(rawFileText: string, passphrase: string): Promise<BackupPayload> {
  let envelope: Partial<EncryptedBackupEnvelope>;
  try {
    envelope = JSON.parse(rawFileText) as Partial<EncryptedBackupEnvelope>;
  } catch {
    throw new Error('Malformed .automsg backup file');
  }
  if (envelope.magic !== BACKUP_MAGIC || !envelope.salt || !envelope.iv || !envelope.ciphertext) {
    throw new Error('Unsupported or corrupted .automsg backup header');
  }

  try {
    const key = await deriveBackupKey(passphrase, fromB64(envelope.salt), envelope.iterations ?? KDF_ITERATIONS);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(envelope.iv) },
      key,
      fromB64(envelope.ciphertext),
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as BackupPayload;
    if (!Array.isArray(parsed.jobs) || !parsed.vault) {
      throw new Error('Invalid backup payload structure');
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Passphrase is required')) throw err;
    throw new Error('Invalid passphrase or corrupted .automsg archive');
  }
}

export const BackupManager = {
  async createEncryptedBackup(passphrase: string): Promise<string> {
    if (VaultStorage.isLocked()) {
      throw new Error('Unlock the Credentials Vault before exporting a backup');
    }
    const payload: BackupPayload = {
      version: 1,
      exportedAt: Date.now(),
      jobs: scheduler.getJobs(),
      vault: VaultStorage.getAll(),
      assistant: VaultStorage.getAssistantSettings(),
      proxies: VaultStorage.getAllProxyConfigs(),
      settings: {
        chimeEnabled: isChimeEnabled(),
        launchOnStartup: isLaunchOnStartup(),
      },
    };
    return encryptBackupPayload(payload, passphrase);
  },

  async restoreEncryptedBackup(
    rawFileText: string,
    passphrase: string,
    mode: RestoreMode = 'merge',
  ): Promise<{ jobsCount: number; accountsCount: number }> {
    const bundle = await decryptBackupPayload(rawFileText, passphrase);

    if (mode === 'overwrite') {
      await VaultStorage.save(bundle.vault);
      scheduler.replaceAll(bundle.jobs);
      setChimeEnabled(bundle.settings.chimeEnabled);
      await setLaunchOnStartup(bundle.settings.launchOnStartup);
    } else {
      const currentVault = VaultStorage.getAll();
      await VaultStorage.save({
        whatsapp: mergeList(currentVault.whatsapp, bundle.vault.whatsapp),
        instagram: mergeList(currentVault.instagram, bundle.vault.instagram),
        facebook: mergeList(currentVault.facebook, bundle.vault.facebook),
        tiktok: mergeList(currentVault.tiktok, bundle.vault.tiktok),
        x: mergeList(currentVault.x, bundle.vault.x),
        gmail: mergeList(currentVault.gmail, bundle.vault.gmail),
        youtube: mergeList(currentVault.youtube, bundle.vault.youtube),
      });

      const currentJobs = scheduler.getJobs();
      const seenJobIds = new Set(currentJobs.map((j) => j.id));
      const nextJobs = [...currentJobs, ...bundle.jobs.filter((j) => !seenJobIds.has(j.id))];
      scheduler.replaceAll(nextJobs);
    }

    if (bundle.assistant) {
      await VaultStorage.updateAssistantSettings(bundle.assistant);
    }
    if (bundle.proxies) {
      await VaultStorage.saveProxyConfigs(bundle.proxies);
    }
    const finalVault = VaultStorage.getAll();
    const accountsCount =
      finalVault.whatsapp.length +
      finalVault.instagram.length +
      finalVault.facebook.length +
      finalVault.tiktok.length +
      finalVault.x.length +
      finalVault.gmail.length +
      finalVault.youtube.length;

    return { jobsCount: scheduler.getJobs().length, accountsCount };
  },
};
