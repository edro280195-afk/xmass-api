import 'dotenv/config';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseSsl } from './database-ssl.js';
import * as schema from './schema.js';

const { Pool } = pg;

export type DbInstance = NodePgDatabase<typeof schema>;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: pg.Pool;
  public readonly db: DbInstance;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not configured in .env');
    }
    this.pool = new Pool({
      connectionString,
      ssl: databaseSsl(connectionString),
      max: 10,
    });
    this.db = drizzle(this.pool, { schema });
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
