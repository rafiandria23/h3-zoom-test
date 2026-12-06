import { Test, type TestingModule } from '@nestjs/testing';

import { getQueueToken } from '@nestjs/bullmq';

import { CommonService } from '../modules/common';
import { DatabaseService } from '../modules/database/database.service';

import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let app: TestingModule;

  beforeAll(async () => {
    app = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        CommonService,
        {
          provide: DatabaseService,
          useValue: { $queryRaw: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getQueueToken('items'),
          useValue: { getJobCounts: jest.fn().mockResolvedValue({}) },
        },
      ],
    }).compile();
  });

  describe('getHealth', () => {
    it('returns the success envelope', () => {
      const appController = app.get<AppController>(AppController);
      const health = appController.getHealth();

      expect(health.success).toBe(true);
      expect(health.timestamp).toBeInstanceOf(Date);
    });
  });

  describe('getReadiness', () => {
    it('returns the success envelope when dependencies answer', async () => {
      const appController = app.get<AppController>(AppController);

      await expect(appController.getReadiness()).resolves.toMatchObject({
        success: true,
      });
    });
  });
});
