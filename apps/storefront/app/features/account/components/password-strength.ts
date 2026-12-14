/**
 * Password strength estimation (STOREUI12-100).
 *
 * @remarks
 * Zero-dependency heuristic scorer: zxcvbn-class libraries cost more bundle
 * than the entire route budget allows, and the server enforces only length.
 * The score is advisory guidance for the buyer, never an acceptance gate —
 * the contract boundary remains the only enforcement point.
 */

export type PasswordStrengthScore = 0 | 1 | 2 | 3 | 4;

export interface PasswordStrength {
  score: PasswordStrengthScore;
  label: 'Very weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  suggestions: string[];
}

/** Small set of the most frequently breached passwords; exact-match only. */
const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'iloveyou',
  'letmein123',
  'welcome123',
  'abc12345',
]);

function hasLongSequence(value: string): boolean {
  const lower = value.toLowerCase();
  for (let index = 0; index + 3 < lower.length; index += 1) {
    const code = lower.charCodeAt(index);
    if (
      code >= 48 &&
      code <= 122 &&
      lower.charCodeAt(index + 1) === code + 1 &&
      lower.charCodeAt(index + 2) === code + 2 &&
      lower.charCodeAt(index + 3) === code + 3
    ) {
      return true;
    }
  }
  return false;
}

function hasLongRepeat(value: string): boolean {
  return /(.)\1{3,}/.test(value);
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  if (!password) {
    return { score: 0, label: 'Very weak', suggestions: ['Use at least 8 characters.'] };
  }

  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (classes >= 3) score += 1;

  const suggestions: string[] = [];
  if (password.length < 12) suggestions.push('Use 12 or more characters.');
  if (classes < 3) suggestions.push('Mix uppercase and lowercase letters, numbers, or symbols.');

  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    score = 0;
    suggestions.length = 0;
    suggestions.push('This password appears in common breach lists.');
  } else if (hasLongRepeat(password) || hasLongSequence(password)) {
    score = Math.max(0, score - 1) as PasswordStrengthScore;
    suggestions.push('Avoid repeated characters or sequences like abcd or 1234.');
  }

  const clamped = Math.min(4, score) as PasswordStrengthScore;
  const labels: Record<PasswordStrengthScore, PasswordStrength['label']> = {
    0: 'Very weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very strong',
  };
  return { score: clamped, label: labels[clamped], suggestions };
}
