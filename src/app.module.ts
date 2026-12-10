import { Module } from '@nestjs/common';
import { ActivitiesModule } from './activities/activities.module.js';
import { AnnouncementsModule } from './announcements/announcements.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { DatabaseModule } from './db/database.module.js';
import { EventModule } from './event/event.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { FamiliesModule } from './families/families.module.js';
import { PlaylistModule } from './playlist/playlist.module.js';
import { SecretSantaModule } from './secret-santa/secret-santa.module.js';
import { ShoppingModule } from './shopping/shopping.module.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    EventModule,
    FamiliesModule,
    AnnouncementsModule,
    ShoppingModule,
    ActivitiesModule,
    ExpensesModule,
    SecretSantaModule,
    PlaylistModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
