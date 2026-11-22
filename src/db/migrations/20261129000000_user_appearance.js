/** Apariencia personalizada de cada usuario (acento, fondo, fondo del árbol, tamaño del texto). */
export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.jsonb('appearance');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('users', (t) => t.dropColumn('appearance'));
}
