import 'dotenv/config';
import pg from 'pg';
import { databaseSsl } from './database-ssl.js';
import { runMigrations } from './migrations.js';

const { Pool } = pg;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  const pool = new Pool({ connectionString, ssl: databaseSsl(connectionString) });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const { newInviteCodes } = await runMigrations((sql, params) => client.query(sql, params));
    await client.query('COMMIT');

    console.log('Base de datos al día. No se borró ningún dato.');
    if (newInviteCodes > 0) {
      console.log('Se creó el código de invitación. Consúltalo con: npm run invitacion');
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('No se pudo actualizar la base de datos:', err);
  process.exit(1);
});
