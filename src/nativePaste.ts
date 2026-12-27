import { useEffect, useRef, type RefObject } from "react";

/**
 * WebKit needs an editable target for native Command+V, so focus `field` for that one shortcut.
 * The returned ref is true while the focus is borrowed.
 */
export function useNativePaste(field: RefObject<HTMLInputElement | null>) {
  const temporaryTarget = useRef(false);
  useEffect(() => {
    // Only the paste event imports items, so one shortcut can never import twice.
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v" &&
          !e.defaultPrevented && !(e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]"))) {
        const previous = document.activeElement;
        const el = field.current;
        if (!el) return;
        temporaryTarget.current = true;
        el.focus({ preventScroll: true });
        window.setTimeout(() => {
          temporaryTarget.current = false;
          if (document.activeElement !== el) return;
          el.blur();
          if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
        }, 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [field]);
  return temporaryTarget;
}
