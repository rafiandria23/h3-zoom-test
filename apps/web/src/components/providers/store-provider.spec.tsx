import React, { type FC } from 'react';
import { render, screen } from '@testing-library/react';
import { useStore } from 'react-redux';

const mockSetupListeners = jest.fn();
jest.mock('@reduxjs/toolkit/query', () => ({
  ...jest.requireActual('@reduxjs/toolkit/query'),
  setupListeners: (...args: unknown[]) => mockSetupListeners(...args),
}));

import { StoreProvider } from './store-provider';

describe('StoreProvider', () => {
  it('provides a store to its children and wires RTK Query listeners to it', () => {
    const dispatches: unknown[] = [];
    const Capture: FC = () => {
      dispatches.push(useStore().dispatch);
      return <span>child</span>;
    };

    render(
      <StoreProvider>
        <Capture />
      </StoreProvider>,
    );

    expect(screen.getByText('child')).toBeTruthy();
    expect(typeof dispatches[0]).toBe('function');
    expect(mockSetupListeners).toHaveBeenCalledWith(dispatches[0]);
  });

  it('keeps one store across re-renders', () => {
    const seen = new Set<unknown>();
    const Capture: FC = () => {
      seen.add(useStore());
      return null;
    };

    const { rerender } = render(
      <StoreProvider>
        <Capture />
      </StoreProvider>,
    );
    rerender(
      <StoreProvider>
        <Capture />
      </StoreProvider>,
    );

    expect(seen.size).toBe(1);
  });
});
