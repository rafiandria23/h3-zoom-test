import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import type { FileService, UploadPart } from './file.service';

function part(filename: string, body: string): UploadPart {
  const bytes = Buffer.from(body);
  return {
    filename,
    mimetype: 'text/plain',
    file: Object.assign(Readable.from([bytes]), { bytesRead: bytes.length }),
  };
}

describe('FileService', () => {
  let cwd: string;
  let service: FileService;

  beforeAll(async () => {
    // UPLOAD_DIR is resolved from cwd at import time, so point cwd at a temp
    // dir first and import afterwards: the spec never writes into the repo.
    cwd = await mkdtemp(join(tmpdir(), 'file-service-'));
    jest.spyOn(process, 'cwd').mockReturnValue(cwd);
    const { FileService } =
      jest.requireActual<typeof import('./file.service')>('./file.service');
    service = new FileService();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await rm(cwd, { recursive: true, force: true });
  });

  it('streams the part to <cwd>/uploads under a unique name and reports its metadata', async () => {
    const stored = await service.store(part('notes.txt', 'hello'));

    expect(stored).toEqual({
      file_ref: expect.stringMatching(/^[0-9a-f-]{36}-notes\.txt$/),
      mime_type: 'text/plain',
      size: 5,
    });
    await expect(
      readFile(join(cwd, 'uploads', stored.file_ref), 'utf8'),
    ).resolves.toBe('hello');
  });

  it('keeps same-named uploads apart', async () => {
    const [a, b] = await Promise.all([
      service.store(part('dup.txt', 'a')),
      service.store(part('dup.txt', 'b')),
    ]);

    expect(a.file_ref).not.toBe(b.file_ref);
    await expect(
      readFile(join(cwd, 'uploads', b.file_ref), 'utf8'),
    ).resolves.toBe('b');
  });
});
