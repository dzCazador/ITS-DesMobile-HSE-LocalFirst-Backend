// src/sync/sync.dto.ts

import { IsArray, IsDateString, IsNotEmpty, IsObject, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { SyncOperation } from '../interface/sync.interface';

// DTO para la solicitud PULL (GET /sync/pull)
export class PullQueryDto {
  @IsDateString() // 'since' debe ser una cadena de fecha válida (ISO) [cite: 170]
  @IsNotEmpty()
  since: string; // lastSyncAt del cliente [cite: 119]
}

// DTO para una operación individual dentro del lote PUSH
export class OperationDto implements SyncOperation {
  @IsString()
  @IsNotEmpty()
  opId: string; // UUID para idempotencia [cite: 90, 356]

  @IsString()
  @IsNotEmpty()
  entityId: string; // ID de la observación 

  @IsString()
  @IsNotEmpty()
  opType: 'INSERT' | 'UPDATE' | 'DELETE'; // Tipo de operación 

  @IsObject()
  @IsNotEmpty()
  payload: any; // El cuerpo del cambio, que debe ser una Observation parcial 
}

// DTO para el lote de operaciones PUSH (POST /sync/apply)
export class ApplyBatchDto {
  @IsString()
  @IsNotEmpty()
  deviceId: string; // ID del dispositivo para auditoría [cite: 81, 224]

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OperationDto)
  operations: OperationDto[]; // Las operaciones del Outbox [cite: 87]
}