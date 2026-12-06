import { Logger, ServiceUnavailableException } from '@nestjs/common';

import { CommonService } from '../modules/common';

import { READINESS_TIMEOUT_MS } from './app.constant';
import { AppService } from './app.service';

function buildService() {
  const db = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
  const itemsQueue = {
    getJobCounts: jest.fn().mockResolvedValue({ waiting: 0 }),
  };
  const service = new AppService(
    new CommonService(),
    db as never,
    itemsQueue as never,
  );
  return { service, db, itemsQueue };
}

describe('AppService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe('getHealth', () => {
    it('returns the success envelope with a timestamp and no data', () => {
      const health = buildService().service.getHealth();

      expect(health.success).toBe(true);
      expect(health.timestamp).toBeInstanceOf(Date);
      expect(health.data).toBeUndefined();
    });
  });

  describe('getReadiness', () => {
    it('succeeds when Postgres and Redis both answer', async () => {
      const { service, db, itemsQueue } = buildService();

      await expect(service.getReadiness()).resolves.toMatchObject({
        success: true,
      });
      expect(db.$queryRaw).toHaveBeenCalled();
      expect(itemsQueue.getJobCounts).toHaveBeenCalledWith('waiting');
    });

    it('reports 503 when Postgres fails', async () => {
      const { service, db } = buildService();
      db.$queryRaw.mockRejectedValueOnce(new Error('connection refused'));

      await expect(service.getReadiness()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('reports 503 when Redis fails', async () => {
      const { service, itemsQueue } = buildService();
      itemsQueue.getJobCounts.mockRejectedValueOnce(new Error('NOAUTH'));

      await expect(service.getReadiness()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('reports 503 when Redis hangs past the timeout', async () => {
      jest.useFakeTimers();
      const { service, itemsQueue } = buildService();
      itemsQueue.getJobCounts.mockReturnValueOnce(new Promise(() => undefined));

      const ready = service.getReadiness();
      const settled = expect(ready).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await jest.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS);

      await settled;
    });
  });
});
