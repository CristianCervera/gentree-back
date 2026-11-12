process.env.NODE_ENV = 'test';

export async function setup() {
  const { db } = await import('../src/db/knex.js');
  await db.migrate.latest();
  await db.destroy();
}
