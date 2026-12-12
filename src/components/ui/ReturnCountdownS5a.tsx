import { Clock } from 'lucide-react';
import {
  evaluateS5aCountdown,
  type ReturnActionSummaryLike,
  type ReturnWindowInfo,
  type S5aCountdownDisplay,
} from '../../lib/returnWindow';
import { S5A_COUNTDOWN_STYLES } from '../../lib/stageStyles';
import { useI18n } from '../../i18n';

export type ReturnCountdownS5aProps = (
  | {
      /** Pre-evaluated `S5aCountdownDisplay` from `evaluateS5aCountdown()` */
      countdown: S5aCountdownDisplay;
      windowInfo?: undefined;
      summary?: undefined;
    }
  | {
      countdown?: undefined;
      windowInfo: ReturnWindowInfo;
      summary: ReturnActionSummaryLike | null | undefined;
    }
) & {
  className?: string;
};

/**
 * Locked `S5a` Return Countdown primitive:
 * - Gated strictly by `needsReturnAction()` (via `evaluateS5aCountdown`); renders `null` when gated off.
 * - `> 10d` (`plenty`): soft green plain text + thin monochrome SVG clock, NO background capsule.
 * - `1–10d` (`urgent`): amber soft capsule + thin monochrome SVG clock.
 * - `<= 0d` (`expired`): red soft capsule + thin monochrome SVG clock.
 */
export function ReturnCountdownS5a(props: ReturnCountdownS5aProps) {
  const { locale } = useI18n();
  const display =
    props.countdown ?? evaluateS5aCountdown(props.windowInfo, props.summary, locale);

  if (!display.visible || !display.tier || !display.label) {
    return null;
  }

  const style = S5A_COUNTDOWN_STYLES[display.tier];
  const className = props.className ?? '';

  if (!style.hasCapsule) {
    return (
      <span
        data-s5a-countdown="true"
        data-s5a-tier={display.tier}
        data-s5a-capsule="false"
        title={display.summaryText || undefined}
        style={{ color: style.text }}
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] font-medium tabular-nums leading-none ${className}`}
      >
        <Clock
          className="h-3 w-3 shrink-0"
          strokeWidth={1.75}
          style={{ color: style.iconColor }}
          aria-hidden="true"
        />
        <span>{display.label}</span>
      </span>
    );
  }

  return (
    <span
      data-s5a-countdown="true"
      data-s5a-tier={display.tier}
      data-s5a-capsule="true"
      title={display.summaryText || undefined}
      style={{
        backgroundColor: style.bg,
        color: style.text,
      }}
      className={`inline-flex h-[21px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold tabular-nums leading-none shadow-none ${className}`}
    >
      <Clock
        className="h-3 w-3 shrink-0"
        strokeWidth={1.9}
        style={{ color: style.iconColor }}
        aria-hidden="true"
      />
      <span>{display.label}</span>
    </span>
  );
}
