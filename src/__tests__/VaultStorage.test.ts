import { beforeEach, describe, expect, it } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const { VaultStorage, emptyVault } = await import('../core/security/VaultStorage.ts');

describe('VaultStorage multi-account profiles & AES-256-GCM security', () => {
  beforeEach(async () => {
    backingStore.clear();
    await VaultStorage.setPassphrase(null);
    await VaultStorage.save(emptyVault());
  });

  it('manages unlimited account profiles per platform and preserves default fallback', async () => {
    const second = await VaultStorage.addAccount('whatsapp', 'Support #2', {
      authMode: 'CLOUD_API',
      phoneNumberId: '222000111',
      accessToken: 'WA_TOK_2',
    });
    const third = await VaultStorage.addAccount('whatsapp', 'Outreach #3', {
      authMode: 'WEB_QR',
      qrSessionActive: true,
      qrSessionHandle: '+1 212 555 0188',
    });

    expect(VaultStorage.getAccounts('whatsapp')).toHaveLength(3);
    expect(VaultStorage.resolveAccount('whatsapp', second.id).label).toBe('Support #2');
    expect(VaultStorage.getPlatform('whatsapp', third.id).qrSessionHandle).toBe('+1 212 555 0188');

    await VaultStorage.updateAccount('whatsapp', third.id, { isDefault: true });
    expect(VaultStorage.resolveAccount('whatsapp').id).toBe(third.id);

    await VaultStorage.removeAccount('whatsapp', third.id);
    expect(VaultStorage.getAccounts('whatsapp')).toHaveLength(2);
    expect(VaultStorage.getAccounts('whatsapp').some((a) => a.isDefault)).toBe(true);
  });

  it('encrypts multi-account credentials with PBKDF2 + AES-256-GCM and validates master passphrase', async () => {
    await VaultStorage.updatePlatform('instagram', {
      accountId: '17841400001',
      accessToken: 'IGQVJ_SUPER_SECRET_TOKEN_999',
    });
    await VaultStorage.addAccount('instagram', 'Creator #2', {
      accountId: '17841400002',
      accessToken: 'IGQVJ_SECOND_SECRET_888',
    });

    await VaultStorage.setPassphrase('correct-horse-battery');
    expect(VaultStorage.isEncrypted()).toBe(true);

    const rawStored = backingStore.get('auto_messenger_vault_v1') ?? '';
    expect(rawStored).toContain('"encrypted":true');
    expect(rawStored).not.toContain('IGQVJ_SUPER_SECRET_TOKEN_999');
    expect(rawStored).not.toContain('IGQVJ_SECOND_SECRET_888');

    VaultStorage.lockSession();
    expect(VaultStorage.isLocked()).toBe(true);
    expect(VaultStorage.getPlatform('instagram').accessToken).toBe('');

    expect(await VaultStorage.unlock('wrong-passphrase')).toBe(false);
    expect(await VaultStorage.unlock('correct-horse-battery')).toBe(true);
    expect(VaultStorage.getAccounts('instagram')).toHaveLength(2);
    expect(VaultStorage.getPlatform('instagram').accessToken).toBe('IGQVJ_SUPER_SECRET_TOKEN_999');
  });
});
