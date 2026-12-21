import { useEffect, useRef } from 'react';

export interface KeyboardShortcutHandlers {
  onCompose?: () => void;
  onSearch?: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  onLike?: () => void;
  onEscape?: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers, enabled = true): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handlersRef.current.onEscape?.();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === 'n') {
        event.preventDefault();
        handlersRef.current.onCompose?.();
      } else if (event.key === '/') {
        event.preventDefault();
        handlersRef.current.onSearch?.();
      } else if (key === 'j') {
        event.preventDefault();
        handlersRef.current.onNext?.();
      } else if (key === 'k') {
        event.preventDefault();
        handlersRef.current.onPrev?.();
      } else if (key === 'l') {
        event.preventDefault();
        handlersRef.current.onLike?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
