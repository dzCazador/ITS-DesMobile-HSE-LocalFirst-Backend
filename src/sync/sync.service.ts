// src/sync/sync.service.ts

import { ConflictException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ApplyBatchDto } from './sync.dto';
import { Observation, SyncDelta, SyncOperation } from './sync.interface';

@Injectable()
export class SyncService {
  // Simulación de un repositorio de BD para Observations y un registro de operaciones (Audit/Idempotencia)
  private dbRepository: any; 

  constructor() {
    // Inicialización del repositorio (simulado o inyectado)
    this.dbRepository = {}; 
  }

  /**
   * PUSH Handler: Procesa el lote de operaciones del cliente.
   */
  async handlePushBatch(batch: ApplyBatchDto) {
    // 1. Iniciar Transacción (para garantizar atomicidad) [cite: 109, 66]
    return this.dbRepository.runTransaction(async (transactionalRepo) => {
      const results: { opId: string; status: string; entityVersion?: number; message?: string }[] = [];
      
      // 2. Procesar operaciones en orden estable (FIFO) [cite: 113]
      for (const op of batch.operations) {
        
        // 3. Chequeo de Idempotencia: Verificar si opId ya fue aplicado
        if (await transactionalRepo.isOperationAlreadyApplied(op.opId)) {
          results.push({ opId: op.opId, status: 'IDEMPOTENT_SKIP' }); // Descartar duplicado [cite: 296, 356]
          continue;
        }

        try {
          // 4. Aplicar lógica de reconciliación y LWW
          const updatedRecord = await this.reconcileAndApply(op, transactionalRepo, batch.deviceId);

          // 5. Registrar en Audit Log (quién, cuándo, qué) [cite: 221, 224]
          await transactionalRepo.logAudit(op.opId, batch.deviceId, op.opType, updatedRecord);

          // 6. Marcar opId como procesado (registro de idempotencia)
          await transactionalRepo.markOperationAsApplied(op.opId);

          results.push({ opId: op.opId, status: 'SUCCESS', entityVersion: updatedRecord.version });

        } catch (error) {
          if (error instanceof ConflictException) {
            results.push({ opId: op.opId, status: 'CONFLICT', message: error.message });
            // NOTA: En un 409, el cliente debe re-pull para obtener la versión correcta.
          } else {
            // Un error 5xx genérico (falla del servidor), el cliente debe reintentar con backoff [cite: 299, 114]
            results.push({ opId: op.opId, status: 'FAILED', message: 'Internal Server Error' });
            throw new InternalServerErrorException("Batch failed due to internal error.");
          }
        }
      }

      return { processed: results };
    });
  }


  /**
   * PULL Handler: Consulta el delta de cambios desde el lastSyncAt del cliente.
   */
  async getPullDelta(since: string): Promise<SyncDelta> {
    const serverTime = new Date().toISOString();

    // 1. Consultar cambios: registros donde updatedAt > since O deleted = 1 [cite: 119, 193]
    const changes: Observation[] = await this.dbRepository.findObservationsUpdatedSince(since);
    
    // 2. Filtrar y formatear (incluye Tombstones para los borrados lógicos) [cite: 359]

    return {
      serverTime,
      changes,
    };
  }

  /**
   * Lógica central de conflicto (Control Optimista + LWW)
   * @throws {ConflictException} si hay una colisión de versión
   */
  private async reconcileAndApply(op: SyncOperation, transactionalRepo: any, deviceId: string): Promise<Observation> {
    const existing = await transactionalRepo.getObservationById(op.entityId);
    
    // CASO 1: INSERT (solo aplicable si no existe)
    if (op.opType === 'INSERT') {
        if (existing) {
            // Esto es una colisión de ID. Podría ser un error de negocio o un reintento mal manejado.
            // Decisión: Asumir que el servidor siempre tiene la verdad más nueva si existe.
            throw new ConflictException(`Insert failed: Record ${op.entityId} already exists on server.`);
        }
        // Aplicar INSERT con version=1, updatedAt=serverTime
        const newRecord = { ...op.payload, deviceId, version: 1, updatedAt: new Date().toISOString() } as Observation;
        await transactionalRepo.insertObservation(newRecord);
        return newRecord;
    }

    // A partir de aquí, el registro debe existir (UPDATE o DELETE)
    if (!existing) {
        // El cliente intenta actualizar un registro que no existe/fue borrado.
        // Decisión: Silenciosamente ignorar o registrar como advertencia (Tombstone remoto).
        return existing; 
    }

    // CASO 2: UPDATE y DELETE (Resolver conflicto de versiones)
    const clientVersion = op.payload.version;
    const serverVersion = existing.version;

    // Control Optimista: Si el cliente envió una versión desactualizada, rechazar.
    if (clientVersion && clientVersion < serverVersion) {
        // LWW: El servidor tiene una versión más nueva. El cliente debe hacer PULL.
        throw new ConflictException(`Conflict: Client version ${clientVersion} is outdated (Server: ${serverVersion}). LWW applied.`); // [cite: 300, 275]
    }
    
    // Aplicar cambio: Si pasa la validación, el cliente 'gana'.
    const nextVersion = serverVersion + 1;
    const serverTime = new Date().toISOString();

    const mergedData = { 
        ...existing,
        ...op.payload, 
        version: nextVersion, 
        updatedAt: serverTime, 
        deviceId: deviceId, 
        deleted: op.opType === 'DELETE' ? 1 : 0 // Aplicar soft-delete para DELETE [cite: 81]
    };

    await transactionalRepo.updateObservation(mergedData);
    return mergedData;
  }
}