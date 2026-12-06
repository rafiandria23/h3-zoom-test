import React, { type ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { Provider } from 'react-redux';
import { baseApi } from '@rafiandria23/h3-zoom-test-api-client';

import { makeStore } from '@/redux/store';

import { useAppDispatch, useAppSelector, useAppStore } from './redux';

describe('typed redux hooks', () => {
  const store = makeStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );

  it('read the app store, its state and its dispatch', () => {
    const { result } = renderHook(
      () => ({
        store: useAppStore(),
        dispatch: useAppDispatch(),
        api: useAppSelector((state) => state[baseApi.reducerPath]),
      }),
      { wrapper },
    );

    expect(result.current.store).toBe(store);
    expect(result.current.dispatch).toBe(store.dispatch);
    expect(result.current.api).toBe(store.getState()[baseApi.reducerPath]);
  });
});
