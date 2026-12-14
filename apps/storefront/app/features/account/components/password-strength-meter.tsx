import { evaluatePasswordStrength } from './password-strength';

const SEGMENT_COUNT = 4;

const toneByScore: Record<number, string> = {
  0: 'bg-destructive',
  1: 'bg-destructive',
  2: 'bg-warning',
  3: 'bg-success',
  4: 'bg-success',
};

/**
 * Advisory password strength meter (STOREUI12-100).
 *
 * @remarks
 * - Renders only while the buyer has typed; empty input shows nothing
 * - Color is never the only signal: the label is always visible text and
 *   the whole meter is exposed through the password field description
 * - The score is guidance, not a gate: submission rules live in the schema
 */
export function PasswordStrengthMeter({ password, id }: { password: string; id?: string }) {
  if (!password) return null;
  const strength = evaluatePasswordStrength(password);
  const activeTone = toneByScore[strength.score];

  return (
    <div id={id} className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden>
          {Array.from({ length: SEGMENT_COUNT }, (_, index) => (
            <span
              key={index}
              className={`h-1 flex-1 rounded-full transition-colors ${
                index < strength.score || (strength.score === 0 && index === 0)
                  ? activeTone
                  : 'bg-muted'
              }`}
            />
          ))}
        </div>
        <span className="text-xs font-medium text-foreground">{strength.label}</span>
      </div>
      {strength.suggestions.length > 0 ? (
        <p className="text-xs text-muted-foreground">{strength.suggestions[0]}</p>
      ) : null}
    </div>
  );
}
