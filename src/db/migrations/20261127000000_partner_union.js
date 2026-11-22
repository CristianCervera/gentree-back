/**
 * Datos de la relación de pareja: estado (pareja actual o expareja) y fechas de boda y divorcio.
 * Solo tienen sentido en relaciones de tipo 'partner'.
 */
export async function up(knex) {
  await knex.schema.alterTable('relationships', (t) => {
    t.string('status', 10).notNullable().defaultTo('current');
    t.date('marriage_date');
    t.date('divorce_date');
  });
  await knex.raw(`ALTER TABLE relationships ADD CONSTRAINT relationships_status_check CHECK (status IN ('current', 'ex'))`);
  await knex.raw(
    `ALTER TABLE relationships ADD CONSTRAINT relationships_union_dates_check
     CHECK (divorce_date IS NULL OR marriage_date IS NULL OR divorce_date >= marriage_date)`,
  );
}

export async function down(knex) {
  await knex.raw('ALTER TABLE relationships DROP CONSTRAINT IF EXISTS relationships_union_dates_check');
  await knex.raw('ALTER TABLE relationships DROP CONSTRAINT IF EXISTS relationships_status_check');
  await knex.schema.alterTable('relationships', (t) => {
    t.dropColumn('status');
    t.dropColumn('marriage_date');
    t.dropColumn('divorce_date');
  });
}
