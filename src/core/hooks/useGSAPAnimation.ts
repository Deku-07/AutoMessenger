import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { useCallback, useRef } from 'react';

gsap.registerPlugin(useGSAP);

export interface GSAPAnimationOptions {
  dependencies?: unknown[];
  revertOnUpdate?: boolean;
  defaults?: gsap.TweenVars;
}

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * High-performance standalone bounce press animation for list items and buttons
 * without creating per-component GSAP hooks/contexts.
 */
export const quickBounce = (target: EventTarget | HTMLElement | null): void => {
  if (!target || !(target instanceof HTMLElement) || prefersReducedMotion()) return;
  if ((target as HTMLButtonElement).disabled) return;
  gsap
    .timeline()
    .to(target, { scale: 0.94, y: 1.5, duration: 0.08, ease: 'power2.in', overwrite: 'auto' })
    .to(target, { scale: 1, y: 0, duration: 0.34, ease: 'back.out(2.6)', clearProps: 'transform' });
};

/**
 * Scoped GSAP timeline hook for React components.
 * Returns `scopeRef`, `timelineRef`, `createTimeline` (context-safe), and `bouncePress`
 * for tactile button spring-bounce choreography.
 */
export function useGSAPAnimation<T extends HTMLElement = HTMLDivElement>(
  setup?: (tl: gsap.core.Timeline, scope: T) => void,
  options: GSAPAnimationOptions = {},
) {
  const scopeRef = useRef<T | null>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);

  const { contextSafe } = useGSAP(
    () => {
      const tl = gsap.timeline({
        defaults: {
          duration: prefersReducedMotion() ? 0 : 0.36,
          ease: 'power2.out',
          ...options.defaults,
        },
      });
      timelineRef.current = tl;
      if (scopeRef.current && setup) setup(tl, scopeRef.current);
    },
    {
      scope: scopeRef,
      dependencies: options.dependencies ?? [],
      revertOnUpdate: options.revertOnUpdate ?? false,
    },
  );

  const createTimeline = useCallback(
    (vars?: gsap.TimelineVars) => {
      let tl!: gsap.core.Timeline;
      contextSafe(() => {
        tl = gsap.timeline({
          defaults: { duration: prefersReducedMotion() ? 0 : 0.36, ease: 'power2.out' },
          ...vars,
        });
        timelineRef.current = tl;
      })();
      return tl;
    },
    [contextSafe],
  );

  const bouncePress = useCallback(
    (target: EventTarget | HTMLElement | null) => {
      if (!target || !(target instanceof HTMLElement) || prefersReducedMotion()) return null;
      if ((target as HTMLButtonElement).disabled) return null;
      let tl: gsap.core.Timeline | null = null;
      contextSafe(() => {
        tl = gsap
          .timeline()
          .to(target, { scale: 0.94, y: 1.5, duration: 0.08, ease: 'power2.in', overwrite: 'auto' })
          .to(target, { scale: 1, y: 0, duration: 0.34, ease: 'back.out(2.6)', clearProps: 'transform' });
      })();
      return tl;
    },
    [contextSafe],
  );

  return { scopeRef, timelineRef, createTimeline, bouncePress };
}
