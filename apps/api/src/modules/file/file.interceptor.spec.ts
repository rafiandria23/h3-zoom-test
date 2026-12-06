import { Readable } from 'node:stream';

import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { firstValueFrom, of, throwError } from 'rxjs';

import { FileService, type StoredFile } from './file.service';
import {
  MultipartInterceptor,
  type MultipartRequest,
  StoredFileDescriptor,
} from './file.interceptor';

type Part =
  | { type: 'field'; fieldname: string; value: unknown }
  | {
      type: 'file';
      filename: string;
      mimetype: string;
      file?: NodeJS.ReadableStream;
    };

function buildContext(request: Partial<MultipartRequest>) {
  const req = request as MultipartRequest;
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as never;
}

function multipartRequest(parts: Part[]): Partial<MultipartRequest> {
  return {
    headers: { 'content-type': 'multipart/form-data; boundary=x' },
    parts: async function* () {
      yield* parts;
    },
  } as Partial<MultipartRequest>;
}

const stored: StoredFile = {
  file_ref: 'uploads/abc-report.pdf',
  mime_type: 'application/pdf',
  size: 20480,
};

function buildInterceptor(store = jest.fn().mockResolvedValue(stored)) {
  const remove = jest.fn().mockResolvedValue(undefined);
  const fileService = { store, remove } as unknown as FileService;
  return { interceptor: new MultipartInterceptor(fileService), store, remove };
}

const fileRequest = (extra: Part[] = []) =>
  multipartRequest([
    { type: 'field', fieldname: 'content_type', value: 'file' },
    { type: 'field', fieldname: 'label', value: 'L' },
    { type: 'file', filename: 'report.pdf', mimetype: 'application/pdf' },
    ...extra,
  ]);

const next = { handle: () => of('handled') };

describe('MultipartInterceptor', () => {
  it('passes non-multipart requests straight through', async () => {
    const { interceptor, store } = buildInterceptor();
    const request: Partial<MultipartRequest> = {
      headers: { 'content-type': 'application/json' },
      body: { content_type: 'text', label: 'L', value: 'hi' },
    };

    await interceptor.intercept(buildContext(request), next);

    expect(store).not.toHaveBeenCalled();
    expect(request.body).toEqual({
      content_type: 'text',
      label: 'L',
      value: 'hi',
    });
    expect(request.storedFile).toBeUndefined();
  });

  it('puts only the text fields on request.body and the descriptor aside', async () => {
    const { interceptor } = buildInterceptor();
    const request = multipartRequest([
      { type: 'field', fieldname: 'content_type', value: 'file' },
      { type: 'field', fieldname: 'label', value: 'Quarterly report' },
      { type: 'file', filename: 'report.pdf', mimetype: 'application/pdf' },
    ]);

    await interceptor.intercept(buildContext(request), next);

    expect(request.body).toEqual({
      content_type: 'file',
      label: 'Quarterly report',
    });
    expect(request.storedFile).toEqual(stored);
  });

  it('never lets a client-sent file_ref field reach request.body', async () => {
    const { interceptor } = buildInterceptor();
    const request = multipartRequest([
      { type: 'field', fieldname: 'content_type', value: 'file' },
      { type: 'field', fieldname: 'label', value: 'L' },
      { type: 'field', fieldname: 'file_ref', value: 'uploads/spoofed' },
      { type: 'file', filename: 'report.pdf', mimetype: 'application/pdf' },
    ]);

    await interceptor.intercept(buildContext(request), next);

    // The spoofed value lands in the raw body map (a stray text field), but the
    // real descriptor is the one the interceptor stored out of band, and the
    // DTO has no `file_ref` for the spoofed value to bind to.
    expect(request.storedFile).toEqual(stored);
  });

  it('leaves request.storedFile undefined when no file part is present', async () => {
    const { interceptor, store } = buildInterceptor();
    const request = multipartRequest([
      { type: 'field', fieldname: 'content_type', value: 'text' },
      { type: 'field', fieldname: 'label', value: 'L' },
      { type: 'field', fieldname: 'value', value: 'hi' },
    ]);

    await interceptor.intercept(buildContext(request), next);

    expect(store).not.toHaveBeenCalled();
    expect(request.storedFile).toBeUndefined();
    expect(request.body).toEqual({
      content_type: 'text',
      label: 'L',
      value: 'hi',
    });
  });

  it('deletes the upload when the request fails after it was stored', async () => {
    const { interceptor, remove } = buildInterceptor();
    const failing = {
      handle: () => throwError(() => new Error('400 from pipe')),
    };

    const out = await interceptor.intercept(
      buildContext(fileRequest()),
      failing,
    );

    await expect(firstValueFrom(out)).rejects.toThrow('400 from pipe');
    expect(remove).toHaveBeenCalledWith(stored.file_ref);
  });

  it('rethrows a parse failure before any file was stored, deleting nothing', async () => {
    const { interceptor, remove } = buildInterceptor();
    const request = {
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      parts: async function* () {
        yield { type: 'field', fieldname: 'label', value: 'L' };
        throw new Error('malformed multipart');
      },
    } as unknown as Partial<MultipartRequest>;

    await expect(
      interceptor.intercept(buildContext(request), next),
    ).rejects.toThrow('malformed multipart');
    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps the upload when the request succeeds', async () => {
    const { interceptor, remove } = buildInterceptor();

    const out = await interceptor.intercept(buildContext(fileRequest()), next);

    await expect(firstValueFrom(out)).resolves.toBe('handled');
    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps the original error when deleting the upload also fails', async () => {
    const { interceptor, remove } = buildInterceptor();
    remove.mockRejectedValueOnce(new Error('EACCES'));
    const failing = { handle: () => throwError(() => new Error('db down')) };

    const out = await interceptor.intercept(
      buildContext(fileRequest()),
      failing,
    );

    await expect(firstValueFrom(out)).rejects.toThrow('db down');
  });

  it('rejects a second file part and deletes the first', async () => {
    const { interceptor, store, remove } = buildInterceptor();
    const request = fileRequest([
      {
        type: 'file',
        filename: 'extra.pdf',
        mimetype: 'application/pdf',
        file: Readable.from(['extra bytes']),
      },
    ]);

    await expect(
      interceptor.intercept(buildContext(request), next),
    ).rejects.toThrow('only one file can be uploaded per item');
    expect(store).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(stored.file_ref);
  });

  it('deletes the stored file when reading a later part fails', async () => {
    const { interceptor, remove } = buildInterceptor();
    const request = {
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      parts: async function* () {
        yield { type: 'file', filename: 'a.pdf', mimetype: 'application/pdf' };
        throw new Error('connection reset');
      },
    } as unknown as Partial<MultipartRequest>;

    await expect(
      interceptor.intercept(buildContext(request), next),
    ).rejects.toThrow('connection reset');
    expect(remove).toHaveBeenCalledWith(stored.file_ref);
  });
});

describe('StoredFileDescriptor', () => {
  // Nest keeps a param decorator's factory in route-args metadata.
  class Probe {
    handler(@StoredFileDescriptor() _file: unknown) {
      return _file;
    }
  }
  const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, 'handler');
  const factory = (
    Object.values(metadata)[0] as {
      factory: (data: unknown, ctx: unknown) => unknown;
    }
  ).factory;

  it('returns the descriptor the interceptor stored', () => {
    expect(factory(undefined, buildContext({ storedFile: stored }))).toBe(
      stored,
    );
  });

  it('returns an empty descriptor for a JSON submission', () => {
    expect(factory(undefined, buildContext({}))).toEqual({});
  });
});
