import { splitFullName } from '../../utils/names.js';

/**
 * Nombre y dos apellidos por persona. Los nombres existentes se separan con una heurística
 * ("Ana García López" → Ana / García / López); se pueden corregir después desde la app.
 */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.string('first_surname', 80).notNullable().defaultTo('');
    t.string('second_surname', 80).notNullable().defaultTo('');
  });
  const rows = await knex('persons').select('id', 'name');
  for (const row of rows) {
    const parts = splitFullName(row.name);
    if (!parts.firstSurname) continue;
    await knex('persons').where({ id: row.id }).update({
      name: parts.name.slice(0, 120),
      first_surname: parts.firstSurname.slice(0, 80),
      second_surname: parts.secondSurname.slice(0, 80),
    });
  }
}

export async function down(knex) {
  // Vuelve a juntar el nombre completo antes de borrar las columnas
  await knex.raw(`UPDATE persons SET name = left(trim(concat_ws(' ', name, nullif(first_surname, ''), nullif(second_surname, ''))), 120)`);
  await knex.schema.alterTable('persons', (t) => {
    t.dropColumn('first_surname');
    t.dropColumn('second_surname');
  });
}
