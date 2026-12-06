import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import RootLayout, { metadata } from './layout';

// The root layout renders <html>/<body>, which can't mount inside a test
// container, so render it to markup instead.
describe('RootLayout', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <p>page content</p>
    </RootLayout>,
  );

  it('sets the document title', () => {
    expect(metadata.title).toBe('H3 Zoom Test');
  });

  it('renders the page inside the header/main/footer shell', () => {
    expect(html).toMatch(/^<html lang="en">/);
    expect(html).toContain('<header');
    expect(html).toMatch(/<main[^>]*>.*<p>page content<\/p>.*<\/main>/s);
    expect(html).toContain(`© ${new Date().getFullYear()} rafiandria23`);
  });
});
