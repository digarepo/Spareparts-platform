import { describe, expect, it } from 'vitest';
import { STYLE_REGISTRY } from '@spareparts/ui/providers/ui-config-provider';

describe('shared thin focus styling', () => {
  it.each(Object.entries(STYLE_REGISTRY))(
    'keeps controls at one pixel in the %s style',
    (_style, dna) => {
      for (const classes of [
        dna.input,
        dna.textarea,
        dna.selectTrigger,
        dna.button,
        dna.inputGroup,
      ]) {
        expect(classes).toContain('ring-1');
        expect(classes).not.toMatch(/ring-(?:[2-9]|\[)/);
      }
      expect(dna.button).toContain('focus-visible:ring-ring');
      expect(dna.button).not.toMatch(/ring-ring\//);
    },
  );
});
