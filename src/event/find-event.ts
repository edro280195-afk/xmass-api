import { NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { DatabaseService } from '../db/database.service.js';
import { eventConfig } from '../db/schema.js';

export async function findEvent(dbService: DatabaseService, eventId: string) {
  const [event] = await dbService.db
    .select()
    .from(eventConfig)
    .where(eq(eventConfig.id, eventId));
  if (!event) throw new NotFoundException('Esta celebración ya no existe');
  return event;
}
