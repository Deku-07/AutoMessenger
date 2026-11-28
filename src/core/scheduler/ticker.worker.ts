// Dedicated background ticker so browser tab throttling does not stall scheduled jobs.
const TICK_INTERVAL_MS = 1000;
let timer: ReturnType<typeof setInterval> | undefined;

globalThis.addEventListener('message', (event: MessageEvent<'START' | 'STOP'>) => {
  if (event.data === 'START') {
    if (timer !== undefined) clearInterval(timer);
    timer = setInterval(() => {
      globalThis.postMessage({ type: 'TICK', now: Date.now() });
    }, TICK_INTERVAL_MS);
  } else if (event.data === 'STOP') {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }
});
