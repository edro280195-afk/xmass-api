import 'dotenv/config';
import pg from 'pg';
import { generateInviteCode } from '../auth/invite-code.js';

const { Pool } = pg;

/**
 * Cambios de base de datos que solo AGREGAN cosas. Se puede ejecutar las veces
 * que haga falta: no borra ni modifica la información que ya existe.
 */
const STATEMENTS = [
  `ALTER TABLE event_config ADD COLUMN IF NOT EXISTS invite_code text`,
  `ALTER TABLE event_config ADD COLUMN IF NOT EXISTS hero_photo_id uuid`,
  `CREATE TABLE IF NOT EXISTS photos (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     uploaded_by_member_id uuid
       CONSTRAINT photos_uploaded_by_member_id_members_id_fk
       REFERENCES members(id) ON DELETE SET NULL,
     caption text NOT NULL DEFAULT '',
     mime_type text NOT NULL,
     image_data text NOT NULL,
     thumb_data text NOT NULL,
     width integer NOT NULL DEFAULT 0,
     height integer NOT NULL DEFAULT 0,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS photos_created_at_idx ON photos (created_at)`,
  `ALTER TABLE photos ADD COLUMN IF NOT EXISTS cloud_id text`,
  `ALTER TABLE photos ADD COLUMN IF NOT EXISTS cloud_url text`,
  // Las fotos que viven en la nube no guardan nada en estas dos columnas.
  `ALTER TABLE photos ALTER COLUMN image_data DROP NOT NULL`,
  `ALTER TABLE photos ALTER COLUMN thumb_data DROP NOT NULL`,
];

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    for (const statement of STATEMENTS) {
      await client.query(statement);
    }
    const invite = await client.query(
      `UPDATE event_config SET invite_code = $1
        WHERE id = $2 AND (invite_code IS NULL OR invite_code = '')`,
      [generateInviteCode(), 'navidad-2026'],
    );
    await client.query('COMMIT');

    console.log('Base de datos actualizada. No se borró ningún dato.');
    if (invite.rowCount) {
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
