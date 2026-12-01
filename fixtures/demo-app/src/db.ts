// Database bootstrap — one pool per process.
const databaseUrl = process.env.DATABASE_URL;
const dbPassword = process.env.DB_PASSWORD;

export function assertDbConfig(): boolean {
  return Boolean(databaseUrl && dbPassword);
}
