import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FieldDescription } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { InputGroupInput, InputGroupTextarea } from '@spareparts/ui/components/ui/input-group';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

describe('shared form text hierarchy', () => {
  it.each([Input, Textarea, InputGroupInput, InputGroupTextarea])(
    'separates placeholder typography from entered values',
    (Control) => {
      const html = renderToStaticMarkup(
        <Control placeholder="Enter a reason" defaultValue="Entered value" />,
      );
      expect(html.match(/class="([^"]*)"/)?.[1]?.split(' ')).toContain('font-medium');
      expect(html).toContain('placeholder:font-normal');
      expect(html).toContain('placeholder:text-[length:max(0.75rem,0.875em)]');
      expect(html).toContain('placeholder:opacity-100');
      expect(html).not.toContain('font-light');
    },
  );
  it('keeps descriptions outside controls with a readable secondary hierarchy', () => {
    const html = renderToStaticMarkup(
      <>
        <Textarea aria-describedby="reason-help" />
        <FieldDescription id="reason-help">At least 8 characters.</FieldDescription>
      </>,
    );
    expect(html).toContain('data-slot="field-description"');
    expect(html).toContain('aria-describedby="reason-help"');
    expect(html).toContain('text-xs/relaxed');
    expect(html).toContain('font-normal');
  });
});
