// src/sync/sync.controller.ts

import { Controller, Post, Get, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { SyncService } from './sync.service';
import { ApplyBatchDto, PullQueryDto } from './dto/sync.dto';
import { SyncDelta } from './interface/sync.interface';

// El prefijo 'sync' mapea a /sync/apply y /sync/pull [cite: 168, 170]
@Controller('sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  /**
   * PUSH: Recibe un lote de operaciones del Outbox del cliente.
   * Garantiza idempotencia y aplica la lógica de conflicto.
   */
  @Post('apply')
  @HttpCode(HttpStatus.OK) // Retorna 200 OK si el lote es recibido/aplicado.
  async applyBatch(@Body() batch: ApplyBatchDto) {
    // La lógica real de validación, idempotencia y aplicación está en el servicio.
    // Retorna un resumen de las operaciones aplicadas.
    // En un caso real se usaría un AuthGuard para autenticar al usuario [cite: 182]
    return this.syncService.handlePushBatch(batch);
  }

  /**
   * PULL: Devuelve el delta de cambios (nuevos/modificados/borrados) desde una fecha dada.
   */
  @Get('pull')
  async pullDelta(@Query() query: PullQueryDto): Promise<SyncDelta> {
    // Retorna el delta junto con el serverTime [cite: 171]
    return this.syncService.getPullDelta(query.since);
  }
}