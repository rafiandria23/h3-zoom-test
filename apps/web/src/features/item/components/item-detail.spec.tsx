import React from 'react';
import { render, screen } from '@testing-library/react';
import { Theme } from '@radix-ui/themes';
import type { ItemListEntryDto } from '@rafiandria23/h3-zoom-test-api-client';

import { ItemDetail } from './item-detail';

const base: ItemListEntryDto = {
  id: 'item-1',
  content_type: 'text',
  label: 'Label',
  value: null,
  file_ref: null,
  mime_type: null,
  size: null,
  created_at: '2026-01-01T00:00:00.000Z',
  status: 'pending',
  result: null,
};

const renderDetail = (item: Partial<ItemListEntryDto>) =>
  render(
    <Theme>
      <ItemDetail item={{ ...base, ...item }} />
    </Theme>,
  );

describe('ItemDetail', () => {
  it('shows a value item without file fields, and a dash until scored', () => {
    renderDetail({ value: 'hello' });

    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.queryByText('File ref')).toBeNull();
    expect(screen.queryByText('MIME type')).toBeNull();
    expect(screen.queryByText('Size')).toBeNull();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('shows a numeric value of 0 (not hidden as falsy)', () => {
    renderDetail({ content_type: 'numeric', value: 0 });

    expect(screen.getByText('Value')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('shows the file fields and the score for a processed file item', () => {
    renderDetail({
      content_type: 'file',
      file_ref: 'abc-notes.txt',
      mime_type: 'text/plain',
      size: 0,
      status: 'done',
      result: { score: 73 },
    });

    expect(screen.queryByText('Value')).toBeNull();
    expect(screen.getByText('abc-notes.txt')).toBeTruthy();
    expect(screen.getByText('text/plain')).toBeTruthy();
    expect(screen.getByText('0 bytes')).toBeTruthy();
    expect(screen.getByText('73')).toBeTruthy();
  });
});
