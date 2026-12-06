import { Controller, Get } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

import { AppService } from './app.service';

@ApiExcludeController()
@Controller('/')
export class AppController {
  constructor(private readonly appService: AppService) {}

  /** Liveness: the process answers. Never touches Postgres or Redis. */
  @Get('/')
  getHealth() {
    return this.appService.getHealth();
  }

  /** Readiness: 503 until Postgres and Redis both answer. */
  @Get('/ready')
  getReadiness() {
    return this.appService.getReadiness();
  }
}
