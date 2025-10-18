import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { Observation } from '../entities/observation.entity';

@Module({
imports: [
    // Importamos las entidades que el SyncService usará (Patrón Repositorio)
    TypeOrmModule.forFeature([Observation]),
  ],  
  controllers: [SyncController],
  providers: [SyncService]
})
export class SyncModule {}
