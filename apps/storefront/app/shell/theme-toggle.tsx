import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@spareparts/ui/components/ui/button';
import { useTheme } from '@spareparts/ui/providers/theme-provider';

const THEME_ORDER = ['system', 'light', 'dark'] as const;

type ThemeChoice = (typeof THEME_ORDER)[number];

const THEME_ICONS = {
  system: Monitor,
  light: Sun,
  dark: Moon,
} as const;

/** Tri-state theme control cycling system, light, and dark on each activation. */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const current = THEME_ORDER.includes(theme as ThemeChoice) ? (theme as ThemeChoice) : 'system';
  const next = THEME_ORDER[(THEME_ORDER.indexOf(current) + 1) % THEME_ORDER.length] ?? 'system';
  const Icon = THEME_ICONS[current];

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="min-h-10 min-w-10 sm:min-h-9 sm:min-w-9"
      aria-label={`Theme: ${current}. Activate for ${next}.`}
      title={`Theme: ${current}`}
      onClick={() => setTheme(next)}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
}
