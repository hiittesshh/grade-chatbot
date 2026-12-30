"use client";

import { useEffect, useState } from "react";

/** Seconds left. Counts from the time left the server gave, so a wrong clock on the device or a refresh changes nothing. */
export function useCountdown(remainingMs: number | null): number | null {
  const [left, setLeft] = useState<{ from: number; sec: number } | null>(null);
  useEffect(() => {
    if (remainingMs === null) return;
    const end = performance.now() + remainingMs;
    const tick = () => setLeft({ from: remainingMs, sec: Math.max(0, Math.ceil((end - performance.now()) / 1000)) });
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 500);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [remainingMs]);
  if (remainingMs === null) return null;
  return left?.from === remainingMs ? left.sec : Math.ceil(remainingMs / 1000);
}
