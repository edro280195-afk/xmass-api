/** La base en la nube exige conexión cifrada; una base local de pruebas no la tiene. */
export function databaseSsl(
  connectionString: string | undefined,
): false | { rejectUnauthorized: false } {
  const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(connectionString ?? '');
  return isLocal ? false : { rejectUnauthorized: false };
}
