import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

// Run in a child process: before the fix, a lost connection ended the whole server process.
async function survive(whileConnected: string) {
  const script = `
    import { Database } from './apps/api/dist/database.js';
    const admin = new Database(), database = new Database();
    const pid = (client) => client.query('SELECT pg_backend_pid() AS pid').then((r) => r.rows[0].pid);
    const terminate = async (id) => {
      await admin.pool.query('SELECT pg_terminate_backend($1)', [id]);
      await new Promise((resolve) => setTimeout(resolve, 200));
    };
    ${whileConnected}
    const result = await database.pool.query('SELECT 1 AS ok');
    console.log('recovered ' + result.rows[0].ok);
    await database.onModuleDestroy();
    await admin.onModuleDestroy();
  `;
  return promisify(execFile)(process.execPath, ['--input-type=module', '-e', script]);
}
it('keeps running and reconnects after an idle database connection is lost', async () => {
  const { stdout } = await survive('await terminate(await pid(database.pool));');
  expect(stdout).toContain('recovered 1');
});
it('keeps running when a connection is lost between the queries of a transaction', async () => {
  const { stdout } = await survive(`
    const client = await database.pool.connect();
    await client.query('BEGIN');
    await terminate(await pid(client));
    await client.query('COMMIT').then(() => console.log('unexpected commit'), () => {});
    client.release();
  `);
  expect(stdout).toContain('recovered 1');
  expect(stdout).not.toContain('unexpected commit');
});
