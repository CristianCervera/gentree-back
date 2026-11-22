/**
 * Precisión de la fecha de nacimiento: 'day' (fecha exacta) o 'year' (solo el año).
 * Con solo el año se guarda el 1 de enero de ese año y se devuelve como «AAAA».
 */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.string('birth_precision', 5).notNullable().defaultTo('day');
  });
  await knex.raw(`ALTER TABLE persons ADD CONSTRAINT persons_birth_precision_check CHECK (birth_precision IN ('day', 'year'))`);
}

export async function down(knex) {
  await knex.raw('ALTER TABLE persons DROP CONSTRAINT IF EXISTS persons_birth_precision_check');
  await knex.schema.alterTable('persons', (t) => t.dropColumn('birth_precision'));
}
