/**
 * Administración: roles de usuario, cuentas desactivadas, último acceso y registro de auditoría.
 * Además promueve a superadministrador la cuenta «superadmin» si ya existe (creada para el
 * primer acceso al panel).
 */
export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.string('role', 12).notNullable().defaultTo('user');
    t.boolean('disabled').notNullable().defaultTo(false);
    t.timestamp('last_login_at');
  });
  await knex.raw(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('user', 'admin', 'superadmin'))`);

  await knex.schema.createTable('admin_actions', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('actor_id').references('users.id').onDelete('SET NULL');
    t.string('actor_name', 100).notNullable().defaultTo('');
    t.string('action', 40).notNullable();
    t.string('target_type', 20);
    t.string('target_id', 64);
    t.string('target_label', 200).notNullable().defaultTo('');
    t.jsonb('details');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['created_at']);
  });

  await knex('users').whereRaw('lower(username) = ?', ['superadmin']).update({ role: 'superadmin' });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('admin_actions');
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('role');
    t.dropColumn('disabled');
    t.dropColumn('last_login_at');
  });
}
