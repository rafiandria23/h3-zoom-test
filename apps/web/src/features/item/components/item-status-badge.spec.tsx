import React from 'react';
import { render, screen } from '@testing-library/react';
import { Theme } from '@radix-ui/themes';

import { ItemStatusBadge } from './item-status-badge';

describe('ItemStatusBadge', () => {
  it.each([
    ['done', 'Done', 'green'],
    ['pending', 'Pending', 'amber'],
    ['failed', 'Failed', 'red'],
  ] as const)('renders %s as a %s badge in %s', (status, label, color) => {
    render(
      <Theme>
        <ItemStatusBadge status={status} />
      </Theme>,
    );

    expect(screen.getByText(label).getAttribute('data-accent-color')).toBe(
      color,
    );
  });
});
