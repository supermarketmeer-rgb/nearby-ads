import path from 'node:path';
import type { DatabaseRepository } from './repository.ts';
import { LocalJsonRepository } from './local-json-repository.ts';
import { MysqlRepository } from './mysql-repository.ts';

let singletonRepo: DatabaseRepository | null = null;

/**
 * Environment-driven Database Factory.
 * Automatically selects MySQL when DB_DRIVER=mysql or Railway MYSQL_URL / MYSQLHOST is present.
 * Defaults to local file-backed JSON repository in local development.
 */
export function getRepository(): DatabaseRepository {
  if (singletonRepo) return singletonRepo;

  const hasMysqlEnv = Boolean(
    process.env.MYSQL_URL?.trim() ||
      process.env.MYSQL_PUBLIC_URL?.trim() ||
      process.env.MYSQLHOST?.trim() ||
      process.env.MYSQL_HOST?.trim()
  );
  const driver = (process.env.DB_DRIVER || (hasMysqlEnv ? 'mysql' : 'local')).toLowerCase().trim();
  const dbPath = process.env.LOCAL_DB_PATH || path.join('data', 'nearby_ads_dev.json');

  if (driver === 'mysql') {
    if (!hasMysqlEnv) {
      throw new Error(
        'MySQL driver selected (DB_DRIVER=mysql), but missing MYSQL_URL or MYSQL_HOST/MYSQLHOST env vars.'
      );
    }
    singletonRepo = new MysqlRepository(dbPath);
    return singletonRepo;
  }

  if (driver === 'postgres') {
    throw new Error(
      'PostgreSQL production adapter blueprint is under database/postgres/. Use DB_DRIVER=mysql or local.'
    );
  }

  singletonRepo = new LocalJsonRepository(dbPath);
  return singletonRepo;
}
