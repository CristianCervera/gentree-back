/**
 * Árboles combinados: un árbol puede incluir otros árboles («fuentes»). Sus personas y relaciones se
 * muestran en directo (no se copian) y en el árbol combinado se pueden crear relaciones entre ellas.
 */
export async function up(knex) {
  await knex.schema.createTable('tree_sources', (t) => {
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE');
    t.uuid('source_tree_id').notNullable().references('trees.id').onDelete('CASCADE').index();
    t.uuid('added_by').references('users.id').onDelete('SET NULL');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.primary(['tree_id', 'source_tree_id']);
  });
  await knex.raw('ALTER TABLE tree_sources ADD CONSTRAINT tree_sources_distinct_check CHECK (tree_id <> source_tree_id)');

  // Posición manual, dentro de un árbol combinado, de las personas que vienen de otro árbol
  await knex.schema.createTable('tree_positions', (t) => {
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE');
    t.uuid('person_id').notNullable().references('persons.id').onDelete('CASCADE').index();
    t.double('x').notNullable();
    t.double('y').notNullable();
    t.primary(['tree_id', 'person_id']);
  });

  // La misma pareja (o filiación) puede existir en varios árboles combinados distintos
  await knex.schema.alterTable('relationships', (t) => {
    t.dropUnique(['type', 'person_a_id', 'person_b_id']);
    t.unique(['tree_id', 'type', 'person_a_id', 'person_b_id']);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('relationships', (t) => {
    t.dropUnique(['tree_id', 'type', 'person_a_id', 'person_b_id']);
    t.unique(['type', 'person_a_id', 'person_b_id']);
  });
  await knex.schema.dropTableIfExists('tree_positions');
  await knex.schema.dropTableIfExists('tree_sources');
}
