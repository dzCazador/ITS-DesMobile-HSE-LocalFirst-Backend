// src/sync/sync.service.ts

import { Injectable, ConflictException, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm'; // Se necesita EntityManager para las transacciones
import { Observation } from '../entities/observation.entity';

import { ApplyBatchDto } from './dto/sync.dto';
import { SyncDelta, SyncOperation } from './interface/sync.interface';

@Injectable()
export class SyncService {

    constructor(
        @InjectRepository(Observation)
        private observationRepository: Repository<Observation>,
        // NOTA: Se requeriría @InjectRepository(OutboxEntry) para la tabla de idempotencia
    ) {}

    /**
     * PUSH Handler: Procesa el lote de operaciones del cliente.
     */
    async handlePushBatch(batch: ApplyBatchDto) {
        // 1. Iniciar Transacción (para garantizar atomicidad)
        // Se usa .manager.transaction() para envolver las escrituras.
        return this.observationRepository.manager.transaction(async (transactionalEntityManager: EntityManager) => {
            
            const results: { opId: string; status: string; entityVersion?: number; message?: string }[] = [];
            
            // 2. Procesar operaciones en orden estable (FIFO)
            for (const op of batch.operations) {
                
                // NOTA: En una implementación real, se consultaría una tabla de "OutboxEntry"
                // usando el transactionalEntityManager para verificar el opId.
                // Aquí simulamos que transactionalEntityManager.findOneByOpId() existe
                const isApplied = await this.isOperationAlreadyApplied(transactionalEntityManager, op.opId);

                // 3. Chequeo de Idempotencia: Verificar si opId ya fue aplicado
                if (isApplied) {
                    results.push({ opId: op.opId, status: 'IDEMPOTENT_SKIP' });
                    continue;
                }

                try {
                    // 4. Aplicar lógica de reconciliación y LWW
                    const updatedRecord = await this.reconcileAndApply(op, transactionalEntityManager, batch.deviceId);

                    // 5. Registrar en Audit Log (quién, cuándo, qué)
                    // NOTA: Asumiendo que el método guarda el registro de auditoría.
                    await this.logAudit(transactionalEntityManager, op.opId, batch.deviceId, op.opType, updatedRecord);

                    // 6. Marcar opId como procesado (registro de idempotencia)
                    // NOTA: Asumiendo que el método registra el opId en una tabla de control.
                    await this.markOperationAsApplied(transactionalEntityManager, op.opId);

                    results.push({ opId: op.opId, status: 'SUCCESS', entityVersion: updatedRecord.version });

                } catch (error) {
                    if (error instanceof ConflictException) {
                        // 409: Conflicto de versión/LWW. El cliente debe hacer PULL.
                        results.push({ opId: op.opId, status: 'CONFLICT', message: error.message });
                    } else {
                        // 5xx: Falla del servidor. Se lanza una excepción para hacer rollback de toda la transacción.
                        // El cliente debe reintentar con backoff.
                        results.push({ opId: op.opId, status: 'FAILED', message: 'Internal Server Error' });
                        throw new InternalServerErrorException("Batch failed due to internal error. Rollback initiated.");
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

        // 1. Consultar cambios: registros donde updatedAt > since O deleted = 1
        // Se usa QueryBuilder para construir una consulta SQL eficiente para MySQL.
        const changes: Observation[] = await this.observationRepository.createQueryBuilder('obs')
            .where('obs.updatedAt > :since', { since })
            // Incluir Tombstones (registros borrados lógicamente) que cambiaron después de 'since'
            .orWhere('obs.deleted = 1 AND obs.updatedAt > :since', { since })
            .getMany();

        // 2. Filtrar y formatear (los Tombstones son registros con deleted=1)
        // Map to ensure 'deleted' is 0 | 1 as required by the interface
        const mappedChanges = changes.map(obs => ({
            ...obs,
            deleted: (obs.deleted === 1 ? 1 : 0) as 0 | 1
        })) as import('./interface/sync.interface').Observation[];

        return {
            serverTime,
            changes: mappedChanges,
        };
    }

    // ----------------------------------------------------------------------------------
    // Métodos Auxiliares de Persistencia y Lógica de Sincronización
    // ----------------------------------------------------------------------------------

    /**
     * Lógica central de conflicto (Control Optimista + LWW)
     * @throws {ConflictException} si hay una colisión de versión
     */
    private async reconcileAndApply(op: SyncOperation, transactionalEntityManager: EntityManager, deviceId: string): Promise<Observation> {
        // Se utiliza findOne para obtener el registro dentro de la transacción actual
        const existing = await transactionalEntityManager.findOneBy(Observation, { id: op.entityId });

        const serverTime = new Date().toISOString();

        // CASO 1: INSERT (solo aplicable si no existe)
        if (op.opType === 'INSERT') {
            if (existing) {
                // Colisión de ID. Asumimos que el servidor tiene la verdad.
                throw new ConflictException(`Insert failed: Record ${op.entityId} already exists on server.`);
            }
            // Aplicar INSERT con version=1, updatedAt=serverTime
            const newRecord = { ...op.payload, id: op.entityId, deviceId, version: 1, createdAt: serverTime, updatedAt: serverTime, deleted: 0 } as Observation;
            await transactionalEntityManager.save(Observation, newRecord);
            return newRecord;
        }

        // A partir de aquí, el registro debe existir (UPDATE o DELETE)
        if (!existing) {
            // El cliente intenta actualizar/borrar algo que el servidor no tiene (ej. ya fue purgado).
            throw new ConflictException(`Record ${op.entityId} does not exist on server.`);
        }

        // CASO 2: UPDATE y DELETE (Resolver conflicto de versiones)
        const clientVersion = op.payload.version;
        const serverVersion = existing.version;

        // Control Optimista: Si el cliente envió una versión desactualizada, rechazar.
        if (clientVersion && clientVersion < serverVersion) {
            // LWW: El servidor tiene una versión más nueva. [cite_start]El cliente debe hacer PULL. [cite: 300, 275]
            throw new ConflictException(`Conflict: Client version ${clientVersion} is outdated (Server: ${serverVersion}). LWW applied.`);
        }
        
        // Aplicar cambio. Si pasa la validación, el cliente 'gana' temporalmente.
        const nextVersion = serverVersion + 1;

        const mergedData: Observation = { 
            ...existing, // Propiedades existentes
            ...op.payload, // Sobreescribe con el payload del cliente
            id: op.entityId, // Asegurar que el ID se mantenga
            version: nextVersion, 
            updatedAt: serverTime, 
            deviceId: deviceId, 
            deleted: op.opType === 'DELETE' ? 1 : 0 // Aplicar soft-delete
        };

        await transactionalEntityManager.save(Observation, mergedData);
        return mergedData;
    }

    // ----------------------------------------------------------------------------------
    // Implementaciones simuladas de persistencia (Audit y Idempotencia)
    // ----------------------------------------------------------------------------------

    private async isOperationAlreadyApplied(manager: EntityManager, opId: string): Promise<boolean> {
        // NOTA: Implementación real requeriría consultar una tabla "OutboxProcessed" por el opId.
        // Simulando que no ha sido aplicada para propósitos de la demo.
        return false; 
    }

    private async markOperationAsApplied(manager: EntityManager, opId: string): Promise<void> {
        // NOTA: Implementación real guardaría el opId en una tabla de control.
        // await manager.save(OutboxProcessedEntry, { opId });
    }

    private async logAudit(manager: EntityManager, opId: string, deviceId: string, opType: string, record: Observation): Promise<void> {
        // NOTA: Implementación real guardaría el detalle del cambio en una tabla "AuditLog".
        // await manager.save(AuditLog, { opId, deviceId, opType, entityId: record.id, payload: JSON.stringify(record) });
    }
}