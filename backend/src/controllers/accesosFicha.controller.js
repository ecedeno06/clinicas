const { pool } = require('../config/db');
const { ZONA_HORARIA_DEFAULT } = require('../utils/zonaHoraria');

// Date acepta 2026-02-31 y lo corre a marzo: por eso se compara de vuelta.
const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f)) && new Date(f).toISOString().startsWith(f);
const MAX_FILAS = 500;

// GET /api/accesos-ficha?desde=&hasta=&buscar= -- una fila por dia, persona y
// paciente, solo de la clinica activa. Sin paciente: la lista de pacientes.
async function listar(req, res, next) {
  try {
    const { desde, hasta } = req.query;
    if ([desde, hasta].some((f) => f && !esFecha(f))) {
      return res.status(400).json({ mensaje: 'Las fechas deben tener el formato AAAA-MM-DD' });
    }
    const valores = [req.empresaId];
    const condiciones = ['a.empresa_id = $1'];
    if (desde) { valores.push(desde); condiciones.push(`a.created_at >= ($${valores.length}::date::timestamp at time zone '${ZONA_HORARIA_DEFAULT}')`); }
    if (hasta) { valores.push(hasta); condiciones.push(`a.created_at < (($${valores.length}::date + 1)::timestamp at time zone '${ZONA_HORARIA_DEFAULT}')`); }
    const buscar = String(req.query.buscar || '').trim().slice(0, 100);
    if (buscar) {
      valores.push(`%${buscar.replace(/[\\%_]/g, '\\$&')}%`);
      condiciones.push(`(a.usuario_nombre ilike $${valores.length} or p.nombre ilike $${valores.length} or p.identificacion ilike $${valores.length})`);
    }
    const { rows } = await pool.query(
      `select (a.created_at at time zone '${ZONA_HORARIA_DEFAULT}')::date::text as dia,
              a.usuario_id, a.usuario_nombre, a.rol, coalesce(r.nombre, a.rol) as rol_nombre,
              a.paciente_id, p.nombre as paciente_nombre, p.identificacion as paciente_identificacion,
              array_agg(distinct a.recurso) as recursos, max(a.total) as total,
              array_remove(array_agg(distinct a.ip), null) as conexiones,
              min(a.created_at) as primera, max(a.created_at) as ultima
       from accesos_ficha a
       left join pacientes p on p.id = a.paciente_id
       left join roles r on r.codigo = a.rol
       where ${condiciones.join(' and ')}
       group by 1, a.usuario_id, a.usuario_nombre, a.rol, r.nombre, a.paciente_id, p.nombre, p.identificacion
       order by max(a.created_at) desc
       limit ${MAX_FILAS + 1}`,
      valores
    );
    res.json({ accesos: rows.slice(0, MAX_FILAS), hay_mas: rows.length > MAX_FILAS });
  } catch (err) { next(err); }
}

module.exports = { listar };
