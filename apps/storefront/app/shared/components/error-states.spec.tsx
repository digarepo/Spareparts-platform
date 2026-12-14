import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

import { ApiError } from '../../lib/api';
import { AppErrorState } from './app-error-state';
import { DegradedBanner } from './degraded-banner';
import { NotFoundState } from './not-found-state';

/** STOREUI12-009 smoke: shared degraded states are explicit and support-friendly. */
describe('global error and degraded states', () => {
  it('renders the correlation reference without fabricating details', () => {
    const html = renderToString(
      <AppErrorState
        error={
          new ApiError({
            status: 500,
            code: 'X',
            message: 'Service unavailable',
            correlationId: 'ref-1',
          })
        }
      />,
    );
    expect(html).toContain('Service unavailable');
    expect(html).toContain('ref-1');
  });

  it('renders non-blocking degradation and not-found states explicitly', () => {
    expect(renderToString(<DegradedBanner message="Search is unavailable." />)).toContain(
      'Search is unavailable.',
    );
    expect(
      renderToString(
        <MemoryRouter>
          <NotFoundState title="Not here" />
        </MemoryRouter>,
      ),
    ).toContain('Not here');
  });
});
