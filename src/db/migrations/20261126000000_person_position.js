/** Posición manual de cada persona en el lienzo (null = la coloca la disposición automática). */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.double('pos_x');
    t.double('pos_y');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.dropColumn('pos_x');
    t.dropColumn('pos_y');
  });
}
