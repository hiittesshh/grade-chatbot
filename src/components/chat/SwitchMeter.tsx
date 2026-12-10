import { useId } from "react";

const RULE = "Leaving this page for 2 seconds or more counts as a switch.";

/** Three pips for the tab-switch allowance: caution at 2, error at 3. */
export function SwitchMeter({ count, allowed, showRule }: { count: number; allowed: number; showRule?: boolean }) {
  const tipId = useId();
  const used = Math.min(count, allowed);
  const level = used >= allowed ? "error" : used >= allowed - 1 ? "caution" : "ok";
  const label = `Tab switches: ${used} of ${allowed}. ${RULE}`;
  return (
    <div className="switchmeter" data-level={level} data-switches={used}>
      <div className="switchmeter__row" tabIndex={0} role="img" aria-label={label} aria-describedby={showRule ? undefined : tipId}>
        <span className="switchmeter__title" aria-hidden>
          Switches
        </span>
        <span className="switchmeter__pips" aria-hidden>
          {Array.from({ length: allowed }, (_, i) => (
            <span key={i} className="switchmeter__pip" data-on={i < used ? "true" : undefined} />
          ))}
        </span>
        <span className="switchmeter__n" aria-hidden>
          {used} of {allowed}
        </span>
        {!showRule && (
          <span id={tipId} role="tooltip" className="switchmeter__tip">
            {RULE} After {allowed}, the next one ends the chat.
          </span>
        )}
      </div>
      {showRule && <p className="switchmeter__rule">{RULE} Pasting is off.</p>}
    </div>
  );
}
