import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import type { DevDatabaseState } from '../../shared/types.ts';
import { LocalJsonRepository } from './local-json-repository.ts';

interface StateRow extends RowDataPacket {
  state_json: string;
}

interface UploadRow extends RowDataPacket {
  mime: string;
  data: Buffer;
}

/**
 * Production MySQL Repository (1:1 identical schema & behavior to LocalJsonRepository).
 * Connects via Railway's MYSQL_URL / MYSQLHOST or standard MYSQL_* env vars,
 * auto-creates `nearby_ads_state` on first boot, seeds from clean initial state
 * (preserving Super Admin + Iraqi governorates/cities/categories/plans),
 * and atomically persists every mutation to MySQL.
 */
export class MysqlRepository extends LocalJsonRepository {
  override readonly driverName = 'mysql' as const;
  private pool: Pool | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(seedFilePath: string) {
    super(seedFilePath, true);
  }

  private createPool(): Pool {
    const url = (process.env.MYSQL_URL || process.env.MYSQL_PUBLIC_URL || '').trim();
    if (url) {
      return mysql.createPool({
        uri: url,
        waitForConnections: true,
        connectionLimit: 10,
        charset: 'utf8mb4',
      });
    }

    const host = (process.env.MYSQL_HOST || process.env.MYSQLHOST || 'localhost').trim();
    const port = Number(process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306);
    const database = (process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || 'railway').trim();
    const user = (process.env.MYSQL_USER || process.env.MYSQLUSER || 'root').trim();
    const password = process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD || '';

    return mysql.createPool({
      host,
      port,
      database,
      user,
      password,
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
    });
  }

  async init(): Promise<void> {
    this.pool = this.createPool();

    await this.pool.execute(`
      CREATE TABLE IF NOT EXISTS nearby_ads_state (
        id INT PRIMARY KEY,
        state_json LONGTEXT NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await this.pool.execute(`
      CREATE TABLE IF NOT EXISTS nearby_ads_uploads (
        filename VARCHAR(120) PRIMARY KEY,
        mime VARCHAR(40) NOT NULL,
        data LONGBLOB NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [rows] = await this.pool.query<StateRow[]>(
      'SELECT state_json FROM nearby_ads_state WHERE id = 1 LIMIT 1'
    );

    if (rows.length > 0 && rows[0].state_json) {
      const parsed = JSON.parse(rows[0].state_json) as DevDatabaseState;
      parsed.meta.driver = 'mysql';
      this.state = parsed;
      console.log('MySQL repository loaded existing state from nearby_ads_state.');
    } else {
      this.state.meta.driver = 'mysql';
      this.state.meta.lastUpdatedAt = new Date().toISOString();
      await this.pool.execute(
        'INSERT INTO nearby_ads_state (id, state_json) VALUES (1, ?) ON DUPLICATE KEY UPDATE state_json = VALUES(state_json)',
        [JSON.stringify(this.state)]
      );
      console.log('MySQL repository initialized clean schema & seeded Super Admin + reference data.');
    }
  }

  async saveUpload(fileName: string, mime: string, data: Buffer): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      'INSERT INTO nearby_ads_uploads (filename, mime, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data)',
      [fileName, mime, data]
    );
  }

  async getUpload(fileName: string): Promise<{ mime: string; data: Buffer } | null> {
    if (!this.pool) return null;
    const [rows] = await this.pool.query<UploadRow[]>(
      'SELECT mime, data FROM nearby_ads_uploads WHERE filename = ? LIMIT 1',
      [fileName]
    );
    if (rows.length === 0) return null;
    return {
      mime: rows[0].mime,
      data: Buffer.isBuffer(rows[0].data) ? rows[0].data : Buffer.from(rows[0].data),
    };
  }

  protected override persist(nextState: DevDatabaseState = this.state): void {
    nextState.meta.driver = 'mysql';
    nextState.meta.lastUpdatedAt = new Date().toISOString();
    const payload = JSON.stringify(nextState);

    if (!this.pool) return;
    const pool = this.pool;
    this.writeChain = this.writeChain
      .then(async () => {
        await pool.execute(
          'INSERT INTO nearby_ads_state (id, state_json) VALUES (1, ?) ON DUPLICATE KEY UPDATE state_json = VALUES(state_json)',
          [payload]
        );
      })
      .catch((err) => {
        console.error('MySQL persist error:', err);
      });
  }
}
