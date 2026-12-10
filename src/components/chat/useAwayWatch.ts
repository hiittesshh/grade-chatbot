"use client";

import { useEffect, useRef } from "react";

/**
 * Measures time away from the chat: from the moment the page is hidden or the window loses
 * focus, until it is visible and focused again. Reports every absence; the server decides
 * what counts (2 seconds or more).
 */
export function useAwayWatch(enabled: boolean, onReturn: (ms: number) => void) {
  const awaySince = useRef<number | null>(null);
  const cb = useRef(onReturn);
  useEffect(() => {
    cb.current = onReturn;
  }, [onReturn]);

  useEffect(() => {
    if (!enabled) return;
    const present = () => document.visibilityState === "visible" && document.hasFocus();
    const update = () => {
      if (!present()) {
        if (awaySince.current === null) awaySince.current = performance.now();
      } else if (awaySince.current !== null) {
        const ms = performance.now() - awaySince.current;
        awaySince.current = null;
        cb.current(ms);
      }
    };
    document.addEventListener("visibilitychange", update);
    window.addEventListener("blur", update);
    window.addEventListener("focus", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("blur", update);
      window.removeEventListener("focus", update);
    };
  }, [enabled]);
}
