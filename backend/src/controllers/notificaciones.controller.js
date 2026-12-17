const { pool } = require('../config/db');
const { TIPOS_AVISO, recordarVideollamadas } = require('../utils/notificaciones');
const { TABLA_INEXISTENTE } = require('../utils/logs');

// Campanita y avisos fijos. Todo acotado al usuario de la sesion: nadie ve ni
// toca las de otro. El paciente ve las suyas de todas sus clinicas; el staff,
// solo las de la clinica activa.
const LISTA_MAX = 30;
const AVISOS_MAX = 20;
const CAMPOS = 'n.id, n.tipo, n.titulo, n.mensaje, n.enlace, n.leida_en, n.created_at, e.nombre as empresa_nombre';

function deLaSesion(req) {
  if (req.usuario.rol === 'paciente') {
    return { where: `n.usuario_id = $1 and n.audiencia = 'paciente'`, valores: [req.usuario.id] };
  }
  return {
    where: `n.usuario_id = $1 and n.audiencia = 'staff' and n.empresa_id = $2`,
    valores: [req.usuario.id, req.usuario.empresa_id || null],
  };
}

// GET /api/notificaciones -> { no_leidas, lista, avisos }
// Una sola peticion periodica sirve a la campanita y a los avisos fijos.
async function listar(req, res, next) {
  try {
    if (req.usuario.rol !== 'paciente' && req.usuario.empresa_id) await recordarVideollamadas(req.usuario.id, req.usuario.empresa_id);
    const { where, valores } = deLaSesion(req);
    const desde = `from notificaciones n join empresas e on e.id = n.empresa_id where ${where}`;
    const [lista, conteo, avisos] = await Promise.all([
      pool.query(`select ${CAMPOS} ${desde} order by n.created_at desc limit ${LISTA_MAX}`, valores),
      pool.query(`select count(*)::int as n ${desde} and n.leida_en is null`, valores),
      pool.query(
        `select ${CAMPOS} ${desde} and n.leida_en is null and n.aviso_cerrado_en is null
           and n.tipo = any($${valores.length + 1}::text[])
         order by n.created_at desc limit ${AVISOS_MAX}`,
        [...valores, TIPOS_AVISO]
      ),
    ]);
    res.json({ no_leidas: conteo.rows[0].n, lista: lista.rows, avisos: avisos.rows });
  } catch (err) {
    // Sin la migracion 062 la app sigue funcionando, con la campanita vacia.
    if (err.code === TABLA_INEXISTENTE) return res.json({ no_leidas: 0, lista: [], avisos: [] });
    next(err);
  }
}

// Aplica un cambio a una notificacion propia (:id) o, sin :id, a todas las de
// la sesion.
function accion(sql) {
  return async (req, res, next) => {
    try {
      const { where, valores } = deLaSesion(req);
      const { id } = req.params;
      const consulta = sql(where) + (id ? ` and n.id = $${valores.length + 1}` : '');
      const { rowCount } = await pool.query(consulta, id ? [...valores, id] : valores);
      if (id && !rowCount) return res.status(404).json({ mensaje: 'Notificacion no encontrada' });
      res.json({ afectadas: rowCount });
    } catch (err) { next(err); }
  };
}

module.exports = {
  listar,
  // POST /:id/leida  y  POST /leidas (todas)
  marcarLeida: accion((w) => `update notificaciones n set leida_en = coalesce(n.leida_en, now()) where ${w}`),
  // POST /:id/aviso-cerrado: la X del aviso fijo; sigue sin leer en la campanita.
  cerrarAviso: accion((w) => `update notificaciones n set aviso_cerrado_en = now() where ${w}`),
  // DELETE /:id  y  DELETE /leidas (borra solo las ya leidas)
  eliminar: accion((w) => `delete from notificaciones n where ${w}`),
  eliminarLeidas: accion((w) => `delete from notificaciones n where ${w} and n.leida_en is not null`),
};
