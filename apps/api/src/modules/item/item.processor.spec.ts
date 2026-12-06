import type { Job } from 'bullmq';

import { ItemsProcessor } from './item.processor';
import type { ItemService } from './item.service';

describe('ItemsProcessor', () => {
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
      processor.process({ data: { itemId: 'missing' } } as Job<{
        itemId: string;
      }>),
    ).rejects.toThrow('not found');
  });
});
