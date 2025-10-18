import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { SyncModule } from './sync/sync.module';
import { DatabaseModule } from './database/database.module';

@Module({
  imports: [DatabaseModule,SyncModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
