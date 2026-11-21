import knex from 'knex';
import pg from 'pg';
import knexConfig from '../../knexfile.js';

// Las columnas DATE se devuelven tal cual ("1990-03-12"), sin convertirlas a Date con zona horaria
pg.types.setTypeParser(1082, (value) => value);

export const db = knex(knexConfig);
