// src/database/database.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Observation } from '../entities/observation.entity';
import { envs } from '../config/envs';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'mysql', // 💡 Se especifica el motor MySQL
      host: envs.DB_HOST ,
      port: envs.DB_PORT,
      username: envs.DB_USER,
      password: envs.DB_PASSWORD,
      database: envs.DATABASE,
      entities: [
        Observation,
        // Agregar otras entidades aquí
      ],
      // ¡ATENCIÓN!: Usar synchronize: true solo en desarrollo. En producción, usar migraciones.
      synchronize: envs.SYNC,
    }),
  ],
  // No se exporta nada en el módulo raíz de la DB, solo se inicializa la conexión.
})
export class DatabaseModule {}