'use client';

import { useEffect, useState, type FC, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { setupListeners } from '@reduxjs/toolkit/query';

import { makeStore } from '@/redux/store';

export interface StoreProviderProps {
  children: ReactNode;
}

// Creates the store once on the client and wires RTK Query's refetch-on-focus
// / refetch-on-reconnect listeners.
export const StoreProvider: FC<StoreProviderProps> = ({ children }) => {
  const [store] = useState(makeStore);

  useEffect(() => setupListeners(store.dispatch), [store]);

  return <Provider store={store}>{children}</Provider>;
};
