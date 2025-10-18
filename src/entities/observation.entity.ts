// src/entities/observation.entity.ts
import { Entity, Column, PrimaryColumn } from 'typeorm';

@Entity('observations')
export class Observation {
  @PrimaryColumn('varchar', { length: 36 })
  id: string; // UUID del cliente [cite: 96]

  @Column('varchar')
  title: string;

  @Column('varchar')
  severity: string;

  @Column('text', { nullable: true })
  description: string;

  @Column('datetime') // Usar 'datetime' para MySQL, que es el equivalente de DATETIME/TIMESTAMP
  createdAt: string;

  @Column('datetime')
  updatedAt: string; // Clave para LWW [cite: 125, 273]

  @Column('varchar')
  deviceId: string; // Para auditoría [cite: 81, 178]

  @Column('int', { default: 1 })
  version: number; // Para control optimista [cite: 81, 177]

  @Column('tinyint', { default: 0 })
  deleted: number; // Tombstone: 0=activo, 1=borrado [cite: 96, 360]
}

// NOTA: En una implementación completa, se necesitaría una entidad Outbox y AuditLog [cite: 86, 221]