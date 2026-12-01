import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CopyableId } from './copyable-id';

describe('CopyableId', () => {
  it('renders the full identifier in mono with an accessible copy action', () => {
    const html = renderToStaticMarkup(
      <CopyableId value="01M8RQNXSJN9R4AD5VNKVBF3ZH" label="account ID" />,
    );

    expect(html).toContain('01M8RQNXSJN9R4AD5VNKVBF3ZH');
    expect(html).toContain('font-mono');
    expect(html).toContain('aria-label="Copy account ID"');
  });
});
