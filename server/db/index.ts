import path from 'node:path';
import type { DatabaseRepository } from './repository.ts';
import { LocalJsonRepository } from './local-json-repository.ts';

let singletonRepo: DatabaseRepository | null = null;

/**
 * Environment-driven Database Factory.
 * Set DB_DRIVER=local (default), mysql, or postgres in your environment.
 * Production SQL adapters plug straight into DatabaseRepository without changing business routes.
 */
export function getRepository(): DatabaseRepository {
  if (singletonRepo) return singletonRepo;

  const driver = (process.env.DB_DRIVER || 'local').toLowerCase().trim();

  if (driver === 'mysql') {
    const required = ['MYSQL_HOST', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD'];
    const missing = required.filter((k) => !process.env[k]);
    if (missing.length > 0) {
      throw new Error(
        `MySQL driver selected (DB_DRIVER=mysql), but missing env vars: ${missing.join(', ')}. See database/MIGRATION_GUIDE.md.`
      );
    }
    throw new Error(
      'MySQL production adapter blueprint is ready under database/mysql/ and database/php-api/. Install mysql2 and bind MysqlRepository here during production deployment.'
    );
  }

  if (driver === 'postgres') {
    const required = ['PG_HOST', 'PG_DATABASE', 'PG_USER', 'PG_PASSWORD'];
    const missing = required.filter((k) => !process.env[k]);
    if (missing.length > 0) {
      throw new Error(
        `PostgreSQL driver selected (DB_DRIVER=postgres), but missing env vars: ${missing.join(', ')}. See database/MIGRATION_GUIDE.md.`
      );
    }
    throw new Error(
      'PostgreSQL production adapter blueprint is ready under database/postgres/. Install pg and bind PostgresRepository here during production deployment.'
    );
  }

  const dbPath = process.env.LOCAL_DB_PATH || path.join('data', 'nearby_ads_dev.json');
  singletonRepo = new LocalJsonRepository(dbPath);
  return singletonRepo;
}
