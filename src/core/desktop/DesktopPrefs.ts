const AUTOSTART_KEY = 'auto_messenger_autostart_v1';

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

const getTauri = (): TauriInternals | null =>
  typeof window !== 'undefined'
    ? ((window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__ ?? null)
    : null;

let launchOnStartup =
  typeof localStorage !== 'undefined' ? localStorage.getItem(AUTOSTART_KEY) === '1' : false;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

const tauriBoot = getTauri();
if (tauriBoot) {
  void tauriBoot
    .invoke<boolean>('get_autostart')
    .then((val) => {
      launchOnStartup = Boolean(val);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTOSTART_KEY, launchOnStartup ? '1' : '0');
      }
      notify();
    })
    .catch(() => {});
}

export const isLaunchOnStartup = (): boolean => launchOnStartup;

export async function setLaunchOnStartup(enabled: boolean): Promise<void> {
  launchOnStartup = enabled;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(AUTOSTART_KEY, enabled ? '1' : '0');
  }
  const tauri = getTauri();
  if (tauri) {
    try {
      launchOnStartup = await tauri.invoke<boolean>('set_autostart', { enabled });
    } catch {
      /* keep local preference when outside native installer context */
    }
  }
  notify();
}

export function subscribeDesktopPrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
