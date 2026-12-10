/** Shown over the bottom of the conversation when a reply arrived while the candidate was reading higher up. */
export function JumpToLatest({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="jump arrive">
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
        <path d="M7 2v9.5M2.8 7.5 7 11.7l4.2-4.2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" />
      </svg>
      New message
    </button>
  );
}
