/** Estado de la base de datos, visible en /api/health para diagnosticar despliegues. */
export const dbStatus = {
  state: 'starting', // starting | ok | error
  error: null,
  migratedAt: null,
};
