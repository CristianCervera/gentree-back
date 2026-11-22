/**
 * Enlaces de invitación a un árbol: quien abre el enlace (con sesión) obtiene acceso
 * con el permiso del enlace (solo ver o ver y editar). Pueden caducar y revocarse.
 */
export async function up(knex) {
  await knex.schema.createTable('tree_invites', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE').index();
    t.string('token', 64).notNullable().unique();
    t.string('role', 10).notNullable().defaultTo('viewer');
    t.uuid('created_by').references('users.id').onDelete('SET NULL');
    t.timestamp('expires_at');
    t.integer('uses').notNullable().defaultTo(0);
    t.timestamp('revoked_at');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE tree_invites ADD CONSTRAINT tree_invites_role_check CHECK (role IN ('viewer', 'editor'))`);
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('tree_invites');
}
