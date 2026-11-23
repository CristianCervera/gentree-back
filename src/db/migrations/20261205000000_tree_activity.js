/**
 * Historial de cambios de cada árbol: quién hizo qué y cuándo.
 * `data` guarda los nombres tal como eran en ese momento, para que el historial se lea
 * bien aunque después se borre o se renombre a alguien.
 */
export async function up(knex) {
  await knex.schema.createTable('tree_activity', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE');
    t.uuid('user_id').references('users.id').onDelete('SET NULL');
    t.string('action', 40).notNullable();
    t.jsonb('data').notNullable().defaultTo('{}');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['tree_id', 'created_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('tree_activity');
}
