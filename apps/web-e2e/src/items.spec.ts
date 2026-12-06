import { expect, test, type Page } from '@playwright/test';

// The BullMQ worker is serial (2 s per item) and every browser project shares
// one queue, so allow for a backlog ahead of each item.
const PROCESSED_TIMEOUT_MS = 60_000;

/** Unique per run and per browser project, since all share one database. */
const uniqueLabel = (kind: string) =>
  `e2e ${kind} ${test.info().project.name} ${Date.now()}`;

async function chooseContentType(page: Page, name: string) {
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name, exact: true }).click();
}

/** The row's toggle button; its parent card holds the expanded detail. */
const rowFor = (page: Page, label: string) =>
  page.getByRole('button', { name: label });

test.describe('items', () => {
  test('renders the create form and the item list', async ({ page }) => {
    await page.goto('/');

    await expect(page).toHaveTitle('H3 Zoom Test');
    await expect(
      page.getByRole('heading', { name: 'Create item' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Items' })).toBeVisible();
  });

  test('submits a text item and shows it processed', async ({ page }) => {
    // Unique per run and per browser project, since all share one database.
    const label = `e2e ${test.info().project.name} ${Date.now()}`;

    await page.goto('/');
    await page.getByLabel('Label').fill(label);
    await page.getByLabel('Value').fill('hello from playwright');
    await page.getByRole('button', { name: 'Submit' }).click();

    await expect(
      page.getByText('Item submitted for processing.'),
    ).toBeVisible();

    // The row appears via the list query, then flips Pending -> Done when the
    // BullMQ worker finishes (~2s) and the SSE stream pushes the update.
    const row = page.getByRole('button', { name: label });
    await expect(row).toBeVisible();
    await expect(row.getByText('Done')).toBeVisible({
      timeout: PROCESSED_TIMEOUT_MS,
    });
  });

  test('submits a numeric item and shows its value and score in the detail', async ({
    page,
  }) => {
    const label = uniqueLabel('numeric');

    await page.goto('/');
    await chooseContentType(page, 'Numeric');
    await page.getByLabel('Label').fill(label);
    await page.getByLabel('Value').fill('42.5');
    await page.getByRole('button', { name: 'Submit' }).click();

    const row = rowFor(page, label);
    await expect(row.getByText('Done')).toBeVisible({
      timeout: PROCESSED_TIMEOUT_MS,
    });
    await row.click();

    const detail = row.locator('..');
    await expect(detail.getByText('numeric', { exact: true })).toBeVisible();
    await expect(detail.getByText('42.5', { exact: true })).toBeVisible();
    await expect(detail.getByText(/^\d{1,3}$/)).toBeVisible();
  });

  test('submits a long text item', async ({ page }) => {
    const label = uniqueLabel('long');

    await page.goto('/');
    await chooseContentType(page, 'Long text');
    await page.getByLabel('Label').fill(label);
    await page.getByLabel('Value').fill('line one\nline two');
    await page.getByRole('button', { name: 'Submit' }).click();

    await expect(
      page.getByText('Item submitted for processing.'),
    ).toBeVisible();
    await expect(rowFor(page, label)).toBeVisible();
  });

  test('uploads a file and shows the server-derived file metadata', async ({
    page,
  }) => {
    const label = uniqueLabel('file');
    const body = 'hello from a playwright upload';

    await page.goto('/');
    await chooseContentType(page, 'File');
    await page.getByLabel('Label').fill(label);
    await page.locator('input[type="file"]').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(body),
    });
    await expect(page.getByText('notes.txt')).toBeVisible();
    await page.getByRole('button', { name: 'Submit' }).click();

    await expect(
      page.getByText('Item submitted for processing.'),
    ).toBeVisible();
    // The form resets but stays on File, ready for the next upload.
    await expect(page.getByText('Drag & drop a file here')).toBeVisible();

    const row = rowFor(page, label);
    await row.click();
    const detail = row.locator('..');
    await expect(detail.getByText(/-notes\.txt$/)).toBeVisible();
    await expect(detail.getByText('text/plain')).toBeVisible();
    await expect(detail.getByText(`${body.length} bytes`)).toBeVisible();
  });

  test('blocks an invalid submission client-side without calling the API', async ({
    page,
  }) => {
    const posts: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST') {
        posts.push(req.url());
      }
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Submit' }).click();

    await expect(page.getByText('Label is required.')).toBeVisible();
    await expect(
      page.getByText('Value is required for text content.'),
    ).toBeVisible();
    expect(posts).toEqual([]);
  });

  test('shows the failure callout and keeps the input when the API errors', async ({
    page,
  }) => {
    const label = uniqueLabel('fail');
    await page.route('**/api/v1/items', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, json: { success: false } })
        : route.fallback(),
    );

    await page.goto('/');
    await page.getByLabel('Label').fill(label);
    await page.getByLabel('Value').fill('x');
    await page.getByRole('button', { name: 'Submit' }).click();

    await expect(
      page.getByText('Failed to submit item. Try again.'),
    ).toBeVisible();
    await expect(page.getByLabel('Label')).toHaveValue(label);
  });

  test('pushes a new item and its processing to another open tab over SSE', async ({
    page,
    context,
  }) => {
    const label = uniqueLabel('live');
    const watcher = await context.newPage();
    await watcher.goto('/');
    await expect(watcher.getByText('Live', { exact: true })).toBeVisible();

    await page.goto('/');
    await page.getByLabel('Label').fill(label);
    await page.getByLabel('Value').fill('watch me');
    await page.getByRole('button', { name: 'Submit' }).click();

    // No reload on the watcher: the row and its Done flip arrive over SSE.
    const row = rowFor(watcher, label);
    await expect(row).toBeVisible();
    await expect(row.getByText('Done')).toBeVisible({
      timeout: PROCESSED_TIMEOUT_MS,
    });
  });
});
