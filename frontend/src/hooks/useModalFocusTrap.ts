import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function useModalFocusTrap(isOpen: boolean, containerRef: RefObject<HTMLElement | null>): void {
  const prevFocusedRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  // Capture the trigger before child autoFocus runs during React commit.
  if (isOpen && !wasOpenRef.current) {
    prevFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    wasOpenRef.current = true;
  } else if (!isOpen && wasOpenRef.current) {
    wasOpenRef.current = false;
  }

  useEffect(() => {
    if (!isOpen) {
      const prev = prevFocusedRef.current;
      prevFocusedRef.current = null;
      if (prev?.isConnected) prev.focus();
      return;
    }

    const container = containerRef.current;
    const getFocusable = () =>
      container
        ? Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
            (el) => el.getAttribute('aria-hidden') !== 'true',
          )
        : [];

    if (container && !container.contains(document.activeElement)) {
      getFocusable()[0]?.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !container) return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (!active || !container.contains(active) || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || !container.contains(active) || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, containerRef]);
}
