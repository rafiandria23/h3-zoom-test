import { finished } from 'node:stream/promises';

import {
  BadRequestException,
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { catchError, type Observable } from 'rxjs';

import { FileService, type StoredFile } from './file.service';

/** `FastifyRequest` carrying the descriptor extracted from the uploaded file part. */
export type MultipartRequest = FastifyRequest & { storedFile?: StoredFile };

/**
 * Streams a `multipart/form-data` submission to disk, then splits it in two:
 *
 * - text fields become `request.body`, verbatim — the wire contract is
 *   snake_case, so keys are not rewritten;
 * - the stored-file descriptor (`file_ref` / `mime_type` / `size`) is attached
 *   to `request.storedFile` for the `@StoredFileDescriptor()` param decorator.
 *
 * Keeping the descriptor off `request.body` keeps it out of DTO validation: it
 * is server-derived, so a client must not be able to supply or influence it.
 * Non-multipart requests pass straight through untouched.
 *
 * The file is on disk before the request is validated, so it is deleted again
 * if the request fails later (validation, the controller, the DB or queue).
 * Only one file per item is accepted.
 */
@Injectable()
export class MultipartInterceptor implements NestInterceptor {
  private readonly logger = new Logger(MultipartInterceptor.name);

  constructor(private readonly fileService: FileService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<MultipartRequest>();
    const contentType = request.headers['content-type'] ?? '';

    if (!contentType.includes('multipart/form-data')) {
      return next.handle();
    }

    const fields: Record<string, unknown> = {};
    let storedFile: StoredFile | undefined;
    let extraFiles = 0;

    try {
      for await (const part of request.parts()) {
        if (part.type !== 'file') {
          fields[part.fieldname] = part.value;
        } else if (storedFile) {
          // Read it to the end so the request completes, but don't keep it.
          await finished(part.file.resume());
          extraFiles += 1;
        } else {
          storedFile = await this.fileService.store(part);
        }
      }
    } catch (err) {
      await this.discard(storedFile);
      throw err;
    }

    if (extraFiles > 0) {
      await this.discard(storedFile);
      throw new BadRequestException('only one file can be uploaded per item');
    }

    request.body = fields;
    request.storedFile = storedFile;

    if (!storedFile) {
      return next.handle();
    }

    const uploaded = storedFile;
    return next.handle().pipe(
      catchError(async (err: unknown) => {
        await this.discard(uploaded);
        throw err;
      }),
    );
  }

  private async discard(file?: StoredFile): Promise<void> {
    if (!file) {
      return;
    }

    try {
      await this.fileService.remove(file.file_ref);
    } catch (err) {
      // Keep the original error; an orphaned file is the lesser problem.
      this.logger.warn(`Could not delete upload ${file.file_ref}: ${err}`);
    }
  }
}

/**
 * Resolves to the stored-file descriptor `MultipartInterceptor` extracted from a
 * `multipart/form-data` upload, or `{}` for a JSON submission.
 */
export const StoredFileDescriptor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Partial<StoredFile> => {
    const request = context.switchToHttp().getRequest<MultipartRequest>();

    return request.storedFile ?? {};
  },
);
