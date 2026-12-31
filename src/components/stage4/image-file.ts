import { useEffect, useMemo } from "react";

export const ACCEPT = ["image/png", "image/jpeg", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;

/** What is wrong with a picked file, or "" when it is fine. The server checks again. */
export function fileProblem(f: File): string {
  if (!ACCEPT.includes(f.type)) return "Please choose a PNG, JPEG or WebP image.";
  return f.size > MAX_BYTES ? "That image is over 8 MB." : "";
}

export function usePreview(file: File | null): string | null {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}
