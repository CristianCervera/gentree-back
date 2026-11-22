/** Hijo/a nacido/a fuera del matrimonio: su línea en el árbol se dibuja distinta. */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.boolean('extramarital').notNullable().defaultTo(false);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('persons', (t) => t.dropColumn('extramarital'));
}
