// Tipos de operaciones que el cliente puede enviar
export type OperationType = 'INSERT' | 'UPDATE' | 'DELETE';

// Interfaz para la entidad Observation (versión simplificada en el backend)
export interface Observation {
  id: string; // UUID (PK) [cite: 96]
  title: string; // Título de la observación [cite: 79]
  severity: string; // Severidad de la observación [cite: 79]
  description?: string; // Descripción opcional [cite: 79]
  createdAt: string; // Timestamp de creación [cite: 81]
  updatedAt: string; // Timestamp de la última modificación (clave para LWW) [cite: 81]
  deviceId: string; // ID del dispositivo que realizó el cambio [cite: 81]
  version: number; // Para control optimista/auditoría [cite: 81]
  deleted: 0 | 1; // Para soft-delete (Tombstones) [cite: 81]
}

// Interfaz para una operación individual del Outbox del cliente
export interface SyncOperation {
  opId: string; // Clave para idempotencia [cite: 90, 220, 356]
  entityId: string; // ID de la Observation que se está modificando 
  opType: OperationType; // Tipo de operación (INSERT/UPDATE/DELETE) 
  payload: Partial<Observation>; // Los datos a aplicar 
}

// Estructura de la respuesta PULL (delta)
export interface SyncDelta {
  serverTime: string; // La hora actual del servidor (para que el cliente actualice lastSyncAt) [cite: 121, 171]
  changes: Observation[]; // El array de Observations que el cliente debe fusionar [cite: 119]
}