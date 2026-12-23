// MySQL / MariaDB store. Needs the "mysql2" package (npm install).
// Tables are created on first start. JSON is kept as text so it works the same on MySQL and MariaDB.
const TABLES = [
  `CREATE TABLE IF NOT EXISTS students (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    data LONGTEXT NOT NULL,
    version INT NOT NULL DEFAULT 1,
    updated_at BIGINT NOT NULL,
    updated_by VARCHAR(80) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS settings (
    \`key\` VARCHAR(64) NOT NULL PRIMARY KEY,
    value LONGTEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    updated_by VARCHAR(80) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export async function openMysql(env, mysqlModule) {
  const mysql = mysqlModule || (await import("mysql2/promise").catch(() => {
    throw new Error('The "mysql2" package is missing. Run "npm install" in the project folder.');
  })).default;
  const common = { waitForConnections: true, connectionLimit: Number(env.MYSQL_POOL) || 10, charset: "utf8mb4", connectTimeout: 10_000 };
  const pool = env.MYSQL_URL
    ? mysql.createPool({ uri: env.MYSQL_URL, ...common })
    : mysql.createPool({ host: env.MYSQL_HOST || "localhost", port: Number(env.MYSQL_PORT) || 3306, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, database: env.MYSQL_DATABASE, ...common });
  const tx = async (fn) => {
    const c = await pool.getConnection();
    try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; }
    catch (e) { try { await c.rollback(); } catch { /* connection already gone */ } throw e; }
    finally { c.release(); }
  };
  try { for (const sql of TABLES) await pool.query(sql); }
  catch (e) { await pool.end().catch(() => {}); throw new Error(`Cannot use the MySQL database: ${e.code || ""} ${e.message}`.trim()); }
  const row = (r) => ({ id: r.id, data: r.data, version: Number(r.version), updated_at: Number(r.updated_at), updated_by: r.updated_by });
  return {
    kind: "mysql",
    where: env.MYSQL_URL ? env.MYSQL_URL.replace(/:\/\/([^:@/]+):[^@]*@/, "://$1:***@") : `${env.MYSQL_HOST || "localhost"}/${env.MYSQL_DATABASE || ""}`,
    list: async () => (await pool.query("SELECT id, data, version, updated_at, updated_by FROM students ORDER BY id"))[0].map(row),
    put: (id, data, at, by) => tx(async (c) => {
      await c.query(`INSERT INTO students (id, data, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)
        ON DUPLICATE KEY UPDATE data = VALUES(data), version = version + 1, updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)`, [id, data, at, by]);
      return Number((await c.query("SELECT version FROM students WHERE id = ?", [id]))[0][0].version);
    }),
    // the row is locked while it is read, changed and written back, so two people never overwrite each other
    update: (id, fn, at, by) => tx(async (c) => {
      const [rows] = await c.query("SELECT data, version FROM students WHERE id = ? FOR UPDATE", [id]);
      if (!rows.length) return null;
      const data = JSON.stringify(fn(JSON.parse(rows[0].data)));
      const version = Number(rows[0].version) + 1;
      await c.query("UPDATE students SET data = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ?", [data, version, at, by, id]);
      return { data, version };
    }),
    remove: async (id) => { await pool.query("DELETE FROM students WHERE id = ?", [id]); },
    getSetting: async (key) => (await pool.query("SELECT value FROM settings WHERE `key` = ?", [key]))[0][0]?.value ?? null,
    putSetting: async (key, value, at, by) => {
      await pool.query("INSERT INTO settings (`key`, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)", [key, value, at, by]);
    },
    ping: async () => { await pool.query("SELECT 1"); },
    backup: async () => null, // use mysqldump or your host's backups for MySQL
    wipeForTests: async () => { if (env.METRO_TEST_RESET !== "1") throw new Error("refusing to wipe"); await pool.query("DELETE FROM students"); await pool.query("DELETE FROM settings"); },
    close: async () => { await pool.end(); },
  };
}
