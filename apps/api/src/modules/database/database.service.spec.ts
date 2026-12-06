import type { ConfigService } from '@nestjs/config';

// Keep the real adapter (building it opens no connection); only record its options.
const mockAdapterOptions: unknown[] = [];
jest.mock('@prisma/adapter-pg', () => {
  const actual = jest.requireActual('@prisma/adapter-pg');
  return {
    PrismaPg: jest.fn((options: unknown) => {
      mockAdapterOptions.push(options);
      return new actual.PrismaPg(options);
    }),
  };
});

import { DatabaseService } from './database.service';

function buildConfig(values: Record<string, string | number>) {
  return {
    getOrThrow: jest.fn((key: string) => {
      if (!(key in values)) {
        throw new TypeError(`Configuration key "${key}" does not exist`);
      }
      return values[key];
    }),
  } as unknown as ConfigService;
}

const DB = {
  'db.user': 'app',
  'db.password': 'secret',
  'db.host': '127.0.0.1',
  'db.port': 5432,
  'db.name': 'h3_zoom_test',
};

beforeEach(() => {
  mockAdapterOptions.length = 0;
});

describe('DatabaseService', () => {
  it('builds the Postgres connection string from the db config', () => {
    new DatabaseService(buildConfig(DB));

    expect(mockAdapterOptions).toEqual([
      {
        connectionString:
          'postgresql://app:secret@127.0.0.1:5432/h3_zoom_test?schema=public',
      },
    ]);
  });

  it('URL-encodes credentials and the database name', () => {
    new DatabaseService(
      buildConfig({
        ...DB,
        'db.user': 'a@b',
        'db.password': 'p:ss/w#rd',
        'db.name': 'my db',
      }),
    );

    expect(mockAdapterOptions).toEqual([
      {
        connectionString:
          'postgresql://a%40b:p%3Ass%2Fw%23rd@127.0.0.1:5432/my%20db?schema=public',
      },
    ]);
  });

  it('fails fast when a db setting is missing', () => {
    const incomplete: Record<string, string | number> = { ...DB };
    delete incomplete['db.password'];

    expect(() => new DatabaseService(buildConfig(incomplete))).toThrow(
      'db.password',
    );
  });

  it('connects on module init and disconnects on module destroy', async () => {
    const service = new DatabaseService(buildConfig(DB));
    const connect = jest
      .spyOn(service, '$connect')
      .mockResolvedValue(undefined);
    const disconnect = jest
      .spyOn(service, '$disconnect')
      .mockResolvedValue(undefined);

    await service.onModuleInit();
    expect(connect).toHaveBeenCalledTimes(1);

    await service.onModuleDestroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
