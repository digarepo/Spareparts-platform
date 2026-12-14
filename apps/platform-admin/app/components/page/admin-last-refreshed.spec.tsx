import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AdminLastRefreshed } from './admin-last-refreshed';

describe('AdminLastRefreshed', () => {
  it('renders valid refresh timestamps in EAT with a machine-readable time element', () => {
    const html = renderToStaticMarkup(
      <AdminLastRefreshed refreshedAt="2026-01-05T14:30:45.000Z" />,
    );

    expect(html).toContain('Last refreshed');
    expect(html).toContain('<time');
    expect(html).toContain('dateTime="2026-01-05T14:30:45.000Z"');
    expect(html).toContain('05 Jan 2026, 17:30:45 EAT');
    expect(html).not.toContain('Not available');
  });

  it('fails closed for missing or invalid timestamps instead of guessing freshness', () => {
    const missing = renderToStaticMarkup(<AdminLastRefreshed refreshedAt={null} />);
    const invalid = renderToStaticMarkup(<AdminLastRefreshed refreshedAt="not-a-date" />);

    expect(missing).toContain('Not available');
    expect(invalid).toContain('Not available');
    expect(missing).not.toContain('<time');
    expect(invalid).not.toContain('<time');
  });
});
