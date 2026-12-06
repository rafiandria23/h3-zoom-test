import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import type { OpenAPIObject } from '@nestjs/swagger';

import { AppModule } from './app/app.module';
import { buildOpenApiDocument } from './openapi';

// Same setup as openapi.script.ts: preview mode resolves the whole module graph
// (so a broken import or provider fails here) without instantiating providers,
// so no Postgres or Redis is needed.
describe('buildOpenApiDocument', () => {
  let app: NestFastifyApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(
      AppModule,
      new FastifyAdapter(),
      { preview: true, logger: false },
    );
    app.setGlobalPrefix('/api/v1');
    document = buildOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('describes the API', () => {
    expect(document.info).toMatchObject({
      title: 'H3 Zoom Test API',
      version: '1.0.0',
    });
  });

  it('documents exactly the public item routes under the global prefix', () => {
    expect(Object.keys(document.paths)).toEqual(['/api/v1/items']);
    expect(Object.keys(document.paths['/api/v1/items']).sort()).toEqual([
      'get',
      'post',
    ]);
  });

  it('keeps the SSE stream out of the document (its contract is hand-written)', () => {
    expect(document.paths['/api/v1/items/events']).toBeUndefined();
  });

  it('accepts both JSON and multipart item submissions', () => {
    expect(
      Object.keys(document.paths['/api/v1/items']?.post?.requestBody ?? {}),
    ).toContain('content');
    const content = (
      document.paths['/api/v1/items']?.post?.requestBody as {
        content: Record<string, unknown>;
      }
    ).content;
    expect(Object.keys(content).sort()).toEqual([
      'application/json',
      'multipart/form-data',
    ]);
  });
});
