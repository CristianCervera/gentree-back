/**
 * Precisión de la fecha de fallecimiento: 'day' (exacta) o 'year' (solo el año).
 * Con solo el año se guarda el 31 de diciembre (así nunca queda antes de un nacimiento de ese mismo año).
 */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.string('death_precision', 5).notNullable().defaultTo('day');
  });
  await knex.raw(`ALTER TABLE persons ADD CONSTRAINT persons_death_precision_check CHECK (death_precision IN ('day', 'year'))`);
}

export async function down(knex) {
  await knex.raw('ALTER TABLE persons DROP CONSTRAINT IF EXISTS persons_death_precision_check');
  await knex.schema.alterTable('persons', (t) => t.dropColumn('death_precision'));
}
