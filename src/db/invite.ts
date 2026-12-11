import 'dotenv/config';
import pg from 'pg';
import { databaseSsl } from './database-ssl.js';

const { Pool } = pg;

/** Muestra el enlace de invitación para compartirlo con la familia. */
async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: databaseSsl(process.env.DATABASE_URL),
  });

  const { rows } = await pool.query<{ invite_code: string | null }>(
    'SELECT invite_code FROM event_config WHERE id = $1',
    ['navidad-2026'],
  );
  const code = rows[0]?.invite_code;

  if (code) {
    const base = (process.env.FRONTEND_URL || 'http://localhost:4200').replace(/\/$/, '');
    console.log(`Código de invitación: ${code}`);
    console.log(`Enlace para compartir: ${base}/?invitacion=${code}`);
  } else {
    console.log('Todavía no hay código. Ejecuta primero: npm run db:migrate');
  }

  await pool.end();
}

main().catch((err) => {
  console.error('No se pudo leer el código de invitación:', err);
  process.exit(1);
});
