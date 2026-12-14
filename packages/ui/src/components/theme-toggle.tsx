import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@spareparts/ui/lib/utils';
import { useTheme } from '@spareparts/ui/providers/theme-provider';

import { Button } from './ui/button';

const THEME_ORDER = ['system', 'light', 'dark'] as const;

type ThemeChoice = (typeof THEME_ORDER)[number];

const THEME_ICONS = {
  system: Monitor,
  light: Sun,
  dark: Moon,
} as const;

/** Tri-state theme control cycling system, light, and dark on each activation. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const current = THEME_ORDER.includes(theme as ThemeChoice) ? (theme as ThemeChoice) : 'system';
  const next = THEME_ORDER[(THEME_ORDER.indexOf(current) + 1) % THEME_ORDER.length] ?? 'system';
  const Icon = THEME_ICONS[current];

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('size-10 sm:size-9', className)}
      aria-label={`Theme: ${current}. Activate for ${next}.`}
      title={`Theme: ${current}`}
      onClick={() => setTheme(next)}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
}
