import { useId } from "react";

/**
 * Grade Capital's "G" mark, redrawn as a vector from the official artwork (grade.capital):
 * a thick ring open at the top right, and a quarter disc in the lower right, in Grade's gold.
 */
export function GradeMark({ size = 20, className }: { size?: number; className?: string }) {
  const id = useId();
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <defs>
        <linearGradient id={id} x1="10" y1="5" x2="90" y2="95" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F8B92E" />
          <stop offset="1" stopColor="#FFDA7B" />
        </linearGradient>
      </defs>
      <path d="M85.36 14.64A50 50 0 1 0 46.5 99.88V84.82A35 35 0 1 1 74.75 25.25Z" fill={`url(#${id})`} />
      <path d="M53.5 50.5H100A46.5 46.5 0 0 1 53.5 97Z" fill={`url(#${id})`} />
    </svg>
  );
}

/** The mark on Grade's near-black tile, for light backgrounds. */
export function GradeTile({ size = 30, round }: { size?: number; round?: boolean }) {
  return (
    <span className="gtile" data-round={round || undefined} style={{ width: size, height: size }} aria-hidden>
      <GradeMark size={Math.round(size * 0.62)} />
    </span>
  );
}
