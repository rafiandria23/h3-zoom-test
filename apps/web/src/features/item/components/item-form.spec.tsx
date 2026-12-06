import React from 'react';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { Theme } from '@radix-ui/themes';

const submitTrigger = jest
  .fn()
  .mockReturnValue({ unwrap: () => Promise.resolve({}) });
const uploadFile = jest.fn().mockResolvedValue(undefined);
const resetUpload = jest.fn();

// Mutable hook state, set per test and read on every render.
const IDLE_SUBMIT = { isLoading: false, isSuccess: false, isError: false };
const IDLE_UPLOAD = {
  progress: 0,
  isUploading: false,
  isSuccess: false,
  isError: false,
};
const mockSubmitState = { ...IDLE_SUBMIT };
const mockUploadState = { ...IDLE_UPLOAD };

jest.mock('@rafiandria23/h3-zoom-test-api-client', () => ({
  useItemControllerSubmitMutation: jest.fn(() => [
    submitTrigger,
    mockSubmitState,
  ]),
}));

jest.mock('../hooks/use-item-upload', () => ({
  useItemUpload: jest.fn(() => ({
    upload: uploadFile,
    reset: resetUpload,
    ...mockUploadState,
  })),
}));

import { ItemForm } from './item-form';

// jsdom gaps that Radix Themes primitives (Select) rely on.
beforeAll(() => {
  class ResizeObserverStub {
    observe() {
      /* noop */
    }
    unobserve() {
      /* noop */
    }
    disconnect() {
      /* noop */
    }
  }
  global.ResizeObserver =
    ResizeObserverStub as unknown as typeof ResizeObserver;

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });

  const noop = () => {
    /* noop */
  };
  Element.prototype.hasPointerCapture ||= () => false;
  Element.prototype.setPointerCapture ||= noop;
  Element.prototype.releasePointerCapture ||= noop;
  Element.prototype.scrollIntoView ||= noop;
});

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockSubmitState, IDLE_SUBMIT);
  Object.assign(mockUploadState, IDLE_UPLOAD);
});

function renderForm() {
  return render(
    <Theme>
      <ItemForm />
    </Theme>,
  );
}

function getForm(): HTMLFormElement {
  return screen
    .getByRole('button', { name: /submit/i })
    .closest('form') as HTMLFormElement;
}

// Radix Select supports typeahead on the closed, focused trigger: pressing the
// first letter of an option selects it without opening the listbox (which needs
// more of the DOM than jsdom provides).
function selectContentType(letter: string) {
  const trigger = screen.getByRole('combobox');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: letter });
}

const fillLabel = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('Quarterly report'), {
    target: { value },
  });

const getDropzone = () =>
  screen.getByRole('button', {
    name: /drag and drop, or activate to browse/i,
  });

const getFileInput = () =>
  document.querySelector('input[type="file"]') as HTMLInputElement;

const labelValue = () =>
  (screen.getByPlaceholderText('Quarterly report') as HTMLInputElement).value;

describe('ItemForm', () => {
  it('marks Label and Value as required', () => {
    renderForm();

    expect(screen.getByText('Label').closest('div')?.textContent).toContain(
      '*',
    );
    expect(screen.getByText('Value').closest('div')?.textContent).toContain(
      '*',
    );
  });

  it('blocks submission and shows a required error when Label is empty', async () => {
    renderForm();

    fireEvent.submit(getForm());

    expect(await screen.findByText('Label is required.')).toBeTruthy();
    expect(submitTrigger).not.toHaveBeenCalled();
  });

  it('shows the per-content-type error when the value is missing', async () => {
    renderForm();

    fireEvent.change(screen.getByPlaceholderText('Quarterly report'), {
      target: { value: 'My label' },
    });
    fireEvent.submit(getForm());

    expect(
      await screen.findByText('Value is required for text content.'),
    ).toBeTruthy();
    expect(submitTrigger).not.toHaveBeenCalled();
  });

  it('submits a valid text item through the JSON mutation', async () => {
    renderForm();

    fireEvent.change(screen.getByPlaceholderText('Quarterly report'), {
      target: { value: 'My label' },
    });
    fireEvent.change(screen.getByPlaceholderText('Some text'), {
      target: { value: 'hello' },
    });
    fireEvent.submit(getForm());

    await waitFor(() => {
      expect(submitTrigger).toHaveBeenCalledWith({
        submitItemDto: {
          content_type: 'text',
          label: 'My label',
          value: 'hello',
        },
      });
    });
  });

  it('accepts a dropped file and uploads it', async () => {
    renderForm();

    selectContentType('f');

    const dropzone = await screen.findByRole('button', {
      name: /drag and drop, or activate to browse/i,
    });

    fireEvent.change(screen.getByPlaceholderText('Quarterly report'), {
      target: { value: 'A file' },
    });

    const file = new File(['contents'], 'report.pdf', {
      type: 'application/pdf',
    });

    fireEvent.dragOver(dropzone);
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

    expect(await screen.findByText('report.pdf')).toBeTruthy();

    fireEvent.submit(getForm());

    await waitFor(() => {
      expect(uploadFile).toHaveBeenCalledWith({
        file,
        label: 'A file',
        contentType: 'file',
      });
    });
  });

  it('submits long text as a string', async () => {
    renderForm();
    selectContentType('l');

    fillLabel('Essay');
    fireEvent.change(
      await screen.findByPlaceholderText('A longer piece of text'),
      { target: { value: 'many words' } },
    );
    fireEvent.submit(getForm());

    await waitFor(() => {
      expect(submitTrigger).toHaveBeenCalledWith({
        submitItemDto: {
          content_type: 'long_text',
          label: 'Essay',
          value: 'many words',
        },
      });
    });
  });

  it('coerces a numeric value to a number on submit', async () => {
    renderForm();
    selectContentType('n');

    fillLabel('Answer');
    fireEvent.change(await screen.findByPlaceholderText('42'), {
      target: { value: '42.5' },
    });
    fireEvent.submit(getForm());

    await waitFor(() => {
      expect(submitTrigger).toHaveBeenCalledWith({
        submitItemDto: {
          content_type: 'numeric',
          label: 'Answer',
          value: 42.5,
        },
      });
    });
  });

  it('requires a number for numeric content', async () => {
    renderForm();
    selectContentType('n');

    fillLabel('Answer');
    fireEvent.submit(getForm());

    expect(await screen.findByText('Value must be a number.')).toBeTruthy();
    expect(submitTrigger).not.toHaveBeenCalled();
  });

  it('requires a file for file content', async () => {
    renderForm();
    selectContentType('f');

    fillLabel('A file');
    fireEvent.submit(getForm());

    expect(await screen.findByText('Choose a file to upload.')).toBeTruthy();
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it('clears the value and upload state when the content type changes', async () => {
    renderForm();

    fireEvent.change(screen.getByPlaceholderText('Some text'), {
      target: { value: 'stale' },
    });
    selectContentType('l');

    const textarea = (await screen.findByPlaceholderText(
      'A longer piece of text',
    )) as HTMLTextAreaElement;
    expect(textarea.value).toBe('');
    expect(resetUpload).toHaveBeenCalled();
  });

  it('opens the file picker on click and on Enter/Space, but not other keys', async () => {
    renderForm();
    selectContentType('f');
    await screen.findByText('Drag & drop a file here');
    const click = jest.spyOn(getFileInput(), 'click');

    fireEvent.click(getDropzone());
    fireEvent.keyDown(getDropzone(), { key: 'Enter' });
    fireEvent.keyDown(getDropzone(), { key: ' ' });
    fireEvent.keyDown(getDropzone(), { key: 'a' });

    expect(click).toHaveBeenCalledTimes(3);
  });

  it.each([
    [500, '500 B'],
    [2048, '2.0 KB'],
    [3 * 1024 * 1024, '3.0 MB'],
  ])('shows a browsed %i-byte file as %s', async (bytes, label) => {
    renderForm();
    selectContentType('f');
    await screen.findByText('Drag & drop a file here');

    const file = new File([new Uint8Array(bytes)], 'data.bin');
    fireEvent.change(getFileInput(), { target: { files: [file] } });

    expect(await screen.findByText('data.bin')).toBeTruthy();
    expect(screen.getByText(label)).toBeTruthy();
  });

  it('clears the drag highlight when the drag leaves', async () => {
    renderForm();
    selectContentType('f');
    await screen.findByText('Drag & drop a file here');

    fireEvent.dragOver(getDropzone());
    expect(getDropzone().getAttribute('data-dragging')).toBe('true');
    fireEvent.dragLeave(getDropzone());
    expect(getDropzone().getAttribute('data-dragging')).toBe('false');
  });

  it('while uploading: shows progress, disables submit, and ignores drops and clicks', async () => {
    Object.assign(mockUploadState, { isUploading: true, progress: 40 });
    renderForm();
    selectContentType('f');

    expect(await screen.findByText('Uploading… 40%')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /uploading/i }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    const click = jest.spyOn(getFileInput(), 'click');
    fireEvent.click(getDropzone());
    fireEvent.dragOver(getDropzone());
    fireEvent.drop(getDropzone(), {
      dataTransfer: { files: [new File(['x'], 'late.txt')] },
    });

    expect(click).not.toHaveBeenCalled();
    expect(getDropzone().getAttribute('data-dragging')).toBe('false');
    expect(screen.queryByText('late.txt')).toBeNull();
  });

  it.each([
    ['submit', mockSubmitState],
    ['upload', mockUploadState],
  ])('shows the failure callout when the %s fails', (_, state) => {
    Object.assign(state, { isError: true, isSuccess: true });
    renderForm();

    expect(screen.getByText('Failed to submit item. Try again.')).toBeTruthy();
    expect(screen.queryByText('Item submitted for processing.')).toBeNull();
  });

  it.each([
    ['submit', mockSubmitState],
    ['upload', mockUploadState],
  ])('shows the success callout when the %s succeeds', (_, state) => {
    Object.assign(state, { isSuccess: true });
    renderForm();

    expect(screen.getByText('Item submitted for processing.')).toBeTruthy();
  });

  it('resets the inputs after a successful JSON submit', async () => {
    renderForm();

    fillLabel('My label');
    fireEvent.change(screen.getByPlaceholderText('Some text'), {
      target: { value: 'hello' },
    });
    fireEvent.submit(getForm());

    await waitFor(() => expect(labelValue()).toBe(''));
  });

  it('keeps the inputs when the JSON submit fails', async () => {
    submitTrigger.mockReturnValueOnce({
      unwrap: () => Promise.reject(new Error('500')),
    });
    renderForm();

    fillLabel('My label');
    fireEvent.change(screen.getByPlaceholderText('Some text'), {
      target: { value: 'hello' },
    });
    fireEvent.submit(getForm());

    await waitFor(() => expect(submitTrigger).toHaveBeenCalled());
    expect(labelValue()).toBe('My label');
  });

  it.each([
    ['clears the inputs but stays on File after an upload', 'resolve', ''],
    ['keeps the inputs when an upload fails', 'reject', 'A file'],
  ])('%s', async (_, outcome, expectedLabel) => {
    if (outcome === 'reject') {
      uploadFile.mockRejectedValueOnce(new Error('network'));
    }
    renderForm();
    selectContentType('f');
    await screen.findByText('Drag & drop a file here');

    fillLabel('A file');
    fireEvent.drop(getDropzone(), {
      dataTransfer: { files: [new File(['x'], 'notes.txt')] },
    });
    await screen.findByText('notes.txt');
    fireEvent.submit(getForm());

    await waitFor(() => expect(uploadFile).toHaveBeenCalled());
    await waitFor(() => expect(labelValue()).toBe(expectedLabel));
    expect(getDropzone()).toBeTruthy();
  });

  it('drops a picked file when switching away from File and back', async () => {
    // Radix Select's typeahead joins keys typed within 1 s ("f" then "t"
    // searches "ft"), so let that window lapse between selections.
    jest.useFakeTimers();
    const nextSelection = () => act(() => jest.advanceTimersByTime(1000));
    try {
      renderForm();
      selectContentType('f');
      await screen.findByText('Drag & drop a file here');
      fireEvent.change(getFileInput(), {
        target: { files: [new File(['x'], 'picked.txt')] },
      });
      await screen.findByText('picked.txt');

      nextSelection();
      selectContentType('t');
      await screen.findByPlaceholderText('Some text');
      nextSelection();
      selectContentType('f');

      expect(await screen.findByText('Drag & drop a file here')).toBeTruthy();
      expect(screen.queryByText('picked.txt')).toBeNull();
      expect(getFileInput().value).toBe('');
    } finally {
      jest.useRealTimers();
    }
  });
});
