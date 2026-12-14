// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FitmentIndicator } from './fitment-indicator';
import { readVehicleSelection, writeVehicleSelection, type VehicleSelection } from './fitment-api';
import { VehicleSelectionProvider } from './vehicle-selection-provider';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fitmentResponse(evaluation: 'fit' | 'excluded' | 'unconfirmed') {
  return {
    productId: 'prod-1',
    evaluation,
    edges: [],
  };
}

const selection: VehicleSelection = {
  vehicleId: 'veh-1',
  label: 'Toyota Corolla E140 (2006 to 2013)',
  year: 2010,
};

describe('vehicle selection storage', () => {
  beforeEach(() => window.localStorage.clear());

  it('round-trips a selection and clears it', () => {
    writeVehicleSelection(selection);
    expect(readVehicleSelection()).toEqual(selection);
    writeVehicleSelection(null);
    expect(readVehicleSelection()).toBeNull();
  });

  it('discards malformed entries rather than crashing the storefront', () => {
    window.localStorage.setItem('spareparts.selected-vehicle', '{"vehicleId":42}');
    expect(readVehicleSelection()).toBeNull();
    window.localStorage.setItem('spareparts.selected-vehicle', 'not-json');
    expect(readVehicleSelection()).toBeNull();
  });

  it('keeps the year optional', () => {
    const noYear = { vehicleId: 'veh-2', label: 'Nissan Patrol Y61' };
    writeVehicleSelection(noYear);
    expect(readVehicleSelection()).toEqual({ ...noYear, year: undefined });
  });
});

describe('FitmentIndicator', () => {
  const fetchMock = vi.fn();
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function renderIndicator() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <VehicleSelectionProvider>
            <FitmentIndicator productId="prod-1" />
          </VehicleSelectionProvider>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  it('invites vehicle selection when none exists and never evaluates', async () => {
    await renderIndicator();
    expect(container.textContent).toContain('Compatibility not checked');
    expect(container.textContent).toContain('Select your vehicle');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders declared fit as a positive accountable statement, not a guarantee', async () => {
    writeVehicleSelection(selection);
    fetchMock.mockResolvedValue(jsonResponse(200, fitmentResponse('fit')));
    await renderIndicator();
    expect(container.textContent).toContain('Declared fit for your vehicle');
    expect(container.textContent).toContain('not a marketplace guarantee');
  });

  it('renders declared exclusion as incompatibility', async () => {
    writeVehicleSelection(selection);
    fetchMock.mockResolvedValue(jsonResponse(200, fitmentResponse('excluded')));
    await renderIndicator();
    expect(container.textContent).toContain('Declared incompatible with your vehicle');
  });

  it('renders the neutral unconfirmed state without ever implying incompatibility', async () => {
    writeVehicleSelection(selection);
    fetchMock.mockResolvedValue(jsonResponse(200, fitmentResponse('unconfirmed')));
    await renderIndicator();
    expect(container.textContent).toContain('Compatibility not confirmed');
    expect(container.textContent).toContain('not evidence of incompatibility');
    expect(container.textContent).toContain('may still fit');
  });

  it('passes the selected vehicle and year to the evaluation endpoint', async () => {
    writeVehicleSelection(selection);
    fetchMock.mockResolvedValue(jsonResponse(200, fitmentResponse('fit')));
    await renderIndicator();
    const url = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(url).toContain('/catalog/fitment/products/prod-1');
    expect(url).toContain('vehicleId=veh-1');
    expect(url).toContain('year=2010');
  });
});
