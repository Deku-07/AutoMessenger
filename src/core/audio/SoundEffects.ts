const CHIME_KEY = 'auto_messenger_chime_v1';

let enabled =
  typeof localStorage !== 'undefined' ? localStorage.getItem(CHIME_KEY) !== '0' : true;
let audioCtx: AudioContext | null = null;
const listeners = new Set<() => void>();

export const isChimeEnabled = (): boolean => enabled;

export function setChimeEnabled(next: boolean): void {
  enabled = next;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(CHIME_KEY, next ? '1' : '0');
  }
  listeners.forEach((fn) => fn());
}

export function toggleChime(): void {
  setChimeEnabled(!enabled);
}

export function subscribeChime(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Synthesizes a subtle dual-tone glass delivery chime (D5 -> A5) via native Web Audio API. */
export function playDeliveryChime(): void {
  if (!enabled || typeof window === 'undefined') return;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;

  try {
    audioCtx ??= new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const t0 = audioCtx.currentTime;

    const notes: [freq: number, start: number, dur: number, peak: number][] = [
      [587.33, 0, 0.22, 0.055],
      [880.0, 0.065, 0.3, 0.045],
    ];

    for (const [freq, start, dur, peak] of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0 + start);

      gain.gain.setValueAtTime(0.0001, t0 + start);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.02);
    }
  } catch {
    /* ignore autoplay / audio hardware restrictions */
  }
}
