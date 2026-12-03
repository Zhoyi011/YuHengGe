import { useEffect, useRef } from 'react';

type BackHandler = () => void;

interface RegisteredOverlay {
  id: number;
  handler: BackHandler;
}

const overlayStack: RegisteredOverlay[] = [];
let nextHandlerId = 1;

export function registerOverlayBackHandler(handler: BackHandler): () => void {
  const id = nextHandlerId++;
  overlayStack.push({ id, handler });
  return () => {
    const idx = overlayStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
    }
  };
}

export function hasActiveOverlayHandlers(): boolean {
  return overlayStack.length > 0;
}

/**
 * Invokes and removes only the topmost active modal / drawer / lightbox handler.
 * Returns true if an overlay consumed the back gesture.
 */
export function tryCloseTopOverlay(): boolean {
  if (overlayStack.length === 0) return false;
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return false;
  top.handler();
  return true;
}

/**
 * Registers an active modal, drawer, lightbox, or temporary sub-view on the LIFO back stack.
 * Ensures mobile back gestures / hardware `<` button close the topmost overlay first.
 */
export function useOverlayBackHandler(
  isOpen: boolean,
  onClose: () => void,
  options?: { closeOnEscape?: boolean }
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeOnEscape = options?.closeOnEscape ?? false;

  useEffect(() => {
    if (!isOpen) return;

    const unregister = registerOverlayBackHandler(() => {
      onCloseRef.current();
    });

    const handleNativeBackEvent = (e: Event) => {
      if (e.defaultPrevented) return;
      const top = overlayStack[overlayStack.length - 1];
      if (!top) return;
      e.preventDefault();
      top.handler();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (closeOnEscape && e.key === 'Escape') {
        const top = overlayStack[overlayStack.length - 1];
        if (!top) return;
        top.handler();
      }
    };

    window.addEventListener('yuhengge:back-button', handleNativeBackEvent);
    if (closeOnEscape) {
      window.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      unregister();
      window.removeEventListener('yuhengge:back-button', handleNativeBackEvent);
      if (closeOnEscape) {
        window.removeEventListener('keydown', handleKeyDown);
      }
    };
  }, [isOpen, closeOnEscape]);
}
