import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { SwaggerModule } from '@nestjs/swagger';
import multipart from '@fastify/multipart';

import { AppModule } from './app/app.module';
import { apiConfig } from './configs';
import { NodeEnv } from './modules/common';
import { buildOpenApiDocument } from './openapi';

// Trust the nearest `hops` proxies' X-Forwarded-For entries; none for 0.
const trustProxyHops = (hops: number) =>
  hops > 0 ? (_address: string, hop: number) => hop < hops : false;

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // The adapter exists before ConfigService, so read the factory directly;
    // importing AppModule has already loaded the .env cascade.
    new FastifyAdapter({
      logger: true,
      trustProxy: trustProxyHops(apiConfig().trustProxy),
    }),
  );

  // `@fastify/multipart` falls back to Fastify's `bodyLimit` (1 MiB) for
  // `fileSize` when no limit is given, and rejects larger parts with
  // `FST_REQ_FILE_TOO_LARGE`. Pass `Infinity` to actually run uncapped.
  await app.register(multipart, {
    limits: {
      fileSize: Infinity,
      fieldSize: Infinity,
    },
  });

  const configService = app.get(ConfigService);

  app.setGlobalPrefix('/api/v1');
  app.enableCors({
    origin: configService.get<string>('api.webUrl'),
    credentials: true,
    methods: ['HEAD', 'GET', 'POST'],
  });

  // Run lifecycle hooks (Prisma `$disconnect`, BullMQ `QueueEvents.close`) on
  // SIGTERM/SIGINT — e.g. `docker stop` — instead of being killed mid-flight.
  app.enableShutdownHooks();

  // Swagger UI at the root ('/'), outside the '/api/v1' prefix. Disabled in
  // production. The same document definition feeds the `openapi` target.
  if (process.env.NODE_ENV !== NodeEnv.Production) {
    SwaggerModule.setup('/', app, buildOpenApiDocument(app), {
      useGlobalPrefix: false,
    });
  }

  const apiHost = configService.get<string>('api.host') as string;
  const apiPort = configService.get<number>('api.port') as number;

  await app.listen(apiPort, apiHost);

  Logger.log(`🚀 H3 Zoom Test API is running on: http://${apiHost}:${apiPort}`);
}

// A failed startup (e.g. Redis never became ready) exits non-zero, so the
// container restarts with the error in its log instead of hanging.
bootstrap().catch((err: unknown) => {
  Logger.error(err, 'Bootstrap');
  process.exit(1);
});
