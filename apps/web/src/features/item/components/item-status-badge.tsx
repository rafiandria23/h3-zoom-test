import { type ComponentProps, type FC } from 'react';
import { Badge } from '@radix-ui/themes';
import type { ItemStatus } from '@rafiandria23/h3-zoom-test-api-client';

export interface ItemStatusBadgeProps {
  status: ItemStatus;
}

const BADGES: Record<
  ItemStatus,
  { color: ComponentProps<typeof Badge>['color']; label: string }
> = {
  pending: { color: 'amber', label: 'Pending' },
  done: { color: 'green', label: 'Done' },
  failed: { color: 'red', label: 'Failed' },
};

// `ItemStatus` is derived from the item's event log in apps/api
// (`item.service.ts` -> `listItems`).
export const ItemStatusBadge: FC<ItemStatusBadgeProps> = ({ status }) => {
  const { color, label } = BADGES[status];

  return <Badge color={color}>{label}</Badge>;
};
