import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { ItemsProcessor } from './item.processor';
import type { ItemService } from './item.service';

describe('ItemsProcessor', () => {
  describe('process on failure', () => {
    const attempt = (attemptsMade: number) =>
      ({
        data: { itemId: 'item-1' },
        opts: { attempts: 3 },
        attemptsMade,
      }) as Job<{ itemId: string }>;

    function build(recordFailure = jest.fn().mockResolvedValue(undefined)) {
      const processItem = jest.fn().mockRejectedValue(new Error('db down'));
      const processor = new ItemsProcessor({
        processItem,
        recordFailure,
      } as unknown as ItemService);
      return { processor, recordFailure };
    }

    afterEach(() => jest.restoreAllMocks());

    it('records nothing while retries remain', async () => {
      const { processor, recordFailure } = build();

      await expect(processor.process(attempt(1))).rejects.toThrow('db down');
      expect(recordFailure).not.toHaveBeenCalled();
    });

    it('records the failure on the last attempt, then still fails the job', async () => {
      const { processor, recordFailure } = build();

      await expect(processor.process(attempt(2))).rejects.toThrow('db down');
      expect(recordFailure).toHaveBeenCalledWith('item-1');
    });

    it('keeps the original error when recording the failure fails too', async () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const recordErr = new Error('db still down');
      const { processor } = build(jest.fn().mockRejectedValue(recordErr));

      await expect(processor.process(attempt(2))).rejects.toThrow('db down');
      expect(error).toHaveBeenCalledWith(
        'Could not record the failure of item item-1',
        recordErr,
      );
    });
  });

  it('processes the item named by the job payload', async () => {
    const processItem = jest.fn().mockResolvedValue(undefined);
    const processor = new ItemsProcessor({
      processItem,
    } as unknown as ItemService);

    await processor.process({ data: { itemId: 'item-1' } } as Job<{
      itemId: string;
    }>);

    expect(processItem).toHaveBeenCalledWith('item-1');
  });

  it('propagates a processing failure so BullMQ marks the job failed', async () => {
    const processItem = jest.fn().mockRejectedValue(new Error('not found'));
    const processor = new ItemsProcessor({
      processItem,
    } as unknown as ItemService);

    await expect(
      processor.process({
        data: { itemId: 'missing' },
        opts: { attempts: 3 },
        attemptsMade: 0,
      } as Job<{ itemId: string }>),
    ).rejects.toThrow('not found');
  });

  describe('onFailed', () => {
    const processor = new ItemsProcessor({} as ItemService);
    const err = new Error('db down');
    const job = (attemptsMade: number) =>
      ({
        data: { itemId: 'item-1' },
        opts: { attempts: 3 },
        attemptsMade,
      }) as Job<{ itemId: string }>;

    afterEach(() => jest.restoreAllMocks());

    it('warns while retries remain', () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      processor.onFailed(job(1), err);

      expect(warn).toHaveBeenCalledWith(
        'Processing item item-1 failed (attempt 1/3): db down',
      );
    });

    it('logs an error once the last attempt fails', () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      processor.onFailed(job(3), err);

      expect(error).toHaveBeenCalledWith(
        'Processing item item-1 failed (attempt 3/3): db down',
        err.stack,
      );
    });

    it('logs an error when BullMQ reports no job', () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      processor.onFailed(undefined, err);

      expect(error).toHaveBeenCalledWith(
        'Processing item (unknown) failed (attempt 1/1): db down',
        err.stack,
      );
    });
  });
});
