import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Sse,
  UseGuards,
  UseInterceptors,
  type MessageEvent,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  Observable,
  concatMap,
  defer,
  from,
  interval,
  map,
  startWith,
  tap,
} from 'rxjs';

import {
  ApiSuccessResponse,
  PaginationMetadataDto,
  SSE_HEARTBEAT_INTERVAL_MS,
} from '../common';
import {
  MultipartInterceptor,
  StoredFileDescriptor,
} from '../file/file.interceptor';
import type { StoredFile } from '../file/file.service';
import { ContentType } from '../../generated/prisma/enums';

import {
  ItemDto,
  ItemListEntryDto,
  ListItemsQueryDto,
  SubmitItemDto,
} from './item.dto';
import { ItemService } from './item.service';

@ApiTags('items')
@Controller('/items')
export class ItemController {
  constructor(private readonly itemService: ItemService) {}

  @Post('/')
  // Guards run before interceptors: a throttled upload is never stored.
  @UseGuards(ThrottlerGuard)
  @UseInterceptors(MultipartInterceptor)
  @ApiOperation({
    summary: 'Submit an item for processing',
    description:
      'Persists the item, emits an `item_submitted` event, and enqueues it on the `items` queue.',
  })
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody({ type: SubmitItemDto })
  @ApiSuccessResponse(ItemDto, { description: 'The created item.' })
  @ApiTooManyRequestsResponse({
    description:
      'Too many submissions from this client; retry after `Retry-After` seconds.',
  })
  submit(
    @Body() body: SubmitItemDto,
    @StoredFileDescriptor() storedFile: Partial<StoredFile>,
  ) {
    // The upload is consumed by `MultipartInterceptor`, outside the DTO, so
    // whether a file came with the item can only be checked here.
    const isFileItem = body.content_type === ContentType.file;
    if (isFileItem !== (storedFile.file_ref !== undefined)) {
      // The upload is deleted again by `MultipartInterceptor` on this error.
      throw new BadRequestException(
        isFileItem
          ? 'file is required for content_type "file"'
          : `file is not allowed for content_type "${body.content_type}"`,
      );
    }

    return this.itemService.submitItem({ ...body, ...storedFile });
  }

  @Get('/')
  @ApiOperation({ summary: 'List items with their processing status' })
  @ApiSuccessResponse(ItemListEntryDto, {
    isArray: true,
    metadata: PaginationMetadataDto,
    description:
      'A page of non-deleted items. `metadata.pagination.total` is the row count of the returned page.',
  })
  list(@Query() query: ListItemsQueryDto) {
    return this.itemService.listItems(query);
  }

  @ApiExcludeEndpoint()
  @Sse('/events')
  sseEvents(
    @Headers('last-event-id') lastEventId?: string,
  ): Observable<MessageEvent> {
    let cursor = parseCursor(lastEventId);

    // Drain everything persisted past the current cursor, advancing it as we go.
    // A fresh connection (no valid Last-Event-ID) starts at the live tail rather
    // than replaying the whole log: clients load the current list over REST.
    // The first drain resolves that tail, so it is read after the tick
    // subscription below is in place.
    const drain = (): Observable<MessageEvent> =>
      defer(
        async () => (cursor ??= await this.itemService.latestEventSeq()),
      ).pipe(
        concatMap((since) => from(this.itemService.iterateEventsSince(since))),
        tap((row) => {
          cursor = row.seq;
        }),
        map((row) => row.message),
      );

    // Drain the backlog, then again on every cross-instance queued/processed tick.
    // The ticks are subscribed before the first drain starts, so a tick that
    // lands during the backlog replay is queued, not lost. `concatMap` runs one
    // drain at a time: two concurrent drains would read the same cursor and
    // send the same events twice.
    const stream = this.itemService.processedEvents.pipe(
      startWith(undefined),
      concatMap(() => drain()),
    );

    const heartbeat = interval(SSE_HEARTBEAT_INTERVAL_MS).pipe(
      map((): MessageEvent => ({ type: 'ping', data: {} })),
    );

    return new Observable<MessageEvent>((subscriber) => {
      const sub = stream.subscribe(subscriber);
      sub.add(heartbeat.subscribe((beat) => subscriber.next(beat)));
      return () => sub.unsubscribe();
    });
  }
}

function parseCursor(raw?: string): bigint | null {
  if (!raw) {
    return null;
  }

  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}
