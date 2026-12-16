const { pool } = require('../config/db');
const {
  NIVELES, DIAS_MIN, DIAS_MAX, TABLA_INEXISTENTE, parametrosGuardados, olvidarNiveles, corteRetencion, barrerLogs, registrarLog,
} = require('../utils/logs');
const { ZONA_HORARIA_DEFAULT } = require('../utils/zonaHoraria');

// Pantalla Logs (solo super-admin, todas las clinicas).
const LIMITE = 500;

const fechaValida = (t) => (/^\d{4}-\d{2}-\d{2}$/.test(t || '') ? t : null);
const escaparLike = (t) => String(t).replace(/[\\%_]/g, '\\$&');

function falla(err, res, next) {
  if (err.code === TABLA_INEXISTENTE) {
    return res.status(503).json({ mensaje: 'Los logs aún no están habilitados: falta aplicar la migración 062.' });
  }
  next(err);
}

// GET /api/logs?desde=&hasta=&nivel=&ruta=&mensaje=   (max. 500, recientes primero)
// desde/hasta son dias calendario de Panama, no del servidor (UTC).
async function listar(req, res, next) {
  try {
    const { nivel, ruta, mensaje } = req.query;
    const condiciones = [];
    const valores = [];
    const agregar = (valor, sql) => { valores.push(valor); condiciones.push(sql(`$${valores.length}`)); };

    const desde = fechaValida(req.query.desde);
    const hasta = fechaValida(req.query.hasta);
    const zona = `at time zone '${ZONA_HORARIA_DEFAULT}'`;
    if (desde) agregar(desde, (p) => `l.created_at >= (${p}::date)::timestamp ${zona}`);
    if (hasta) agregar(hasta, (p) => `l.created_at < (${p}::date + 1)::timestamp ${zona}`);
    if (NIVELES.includes(nivel)) agregar(nivel, (p) => `l.nivel = ${p}`);
    if (ruta) agregar(`%${escaparLike(ruta)}%`, (p) => `l.ruta ilike ${p}`);
    if (mensaje) agregar(`%${escaparLike(mensaje)}%`, (p) => `l.mensaje ilike ${p}`);

    const { rows } = await pool.query(
      `select l.*, u.nombre as usuario_nombre, u.email as usuario_email, e.nombre as empresa_nombre
       from logs_sistema l
       left join usuarios u on u.id = l.usuario_id
       left join empresas e on e.id = l.empresa_id
       ${condiciones.length ? `where ${condiciones.join(' and ')}` : ''}
       order by l.created_at desc limit ${LIMITE}`,
      valores
    );
    res.json(rows);
  } catch (err) { falla(err, res, next); }
}

// POST /api/logs/registrar  { mensaje, pantalla }
// El mensaje de exito que vio el usuario en el toast. Errores y rechazos no
// entran por aqui: los registra el servidor, con su detalle.
function registrarExito(req, res) {
  const { mensaje, pantalla } = req.body;
  if (!mensaje || typeof mensaje !== 'string') return res.status(400).json({ mensaje: 'mensaje es requerido' });
  registrarLog(req, { nivel: 'exito', mensaje: mensaje.slice(0, 300), ruta: String(pantalla || ''), conBody: false });
  res.status(202).json({ ok: true });
}

// POST /api/logs/eliminar  { ids, password }
async function eliminar(req, res, next) {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => /^[0-9a-f-]{36}$/i.test(id))) {
      return res.status(400).json({ mensaje: 'Debes indicar al menos un log' });
    }
    const { rowCount } = await pool.query('delete from logs_sistema where id = any($1::uuid[])', [ids]);
    res.json({ eliminados: rowCount });
  } catch (err) { falla(err, res, next); }
}

function leerDias(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= DIAS_MIN && n <= DIAS_MAX ? n : null;
}

// GET /api/logs/parametros?dias=   retencion guardada, peso de la tabla y
// cuantos registros se borrarian con esos dias (o con los guardados).
async function verParametros(req, res, next) {
  try {
    const guardados = await parametrosGuardados();
    const dias = leerDias(req.query.dias) ?? guardados.dias_retencion;
    const { rows } = await pool.query(
      `select count(*)::int as total, min(created_at) as mas_antiguo,
              count(*) filter (where created_at < $1)::int as por_borrar,
              pg_total_relation_size('logs_sistema')::float8 as bytes
       from logs_sistema`,
      [corteRetencion(dias)]
    );
    res.json({ ...guardados, ...rows[0], minimo: DIAS_MIN, maximo: DIAS_MAX });
  } catch (err) { falla(err, res, next); }
}

// PUT /api/logs/parametros  { dias_retencion, niveles, password }
// Guarda y borra de una vez los que ya vencieron con los dias nuevos.
async function guardarParametros(req, res, next) {
  try {
    const dias = leerDias(req.body.dias_retencion);
    if (!dias) return res.status(400).json({ mensaje: `Los días deben estar entre ${DIAS_MIN} y ${DIAS_MAX}` });
    const { niveles } = req.body;
    if (!Array.isArray(niveles) || !niveles.length || niveles.some((n) => !NIVELES.includes(n))) {
      return res.status(400).json({ mensaje: 'Elige al menos un tipo de log' });
    }
    const limpios = NIVELES.filter((n) => niveles.includes(n));
    await pool.query(
      `insert into parametros_logs (id, dias_retencion, niveles) values (1, $1, $2)
       on conflict (id) do update set dias_retencion = excluded.dias_retencion, niveles = excluded.niveles`,
      [dias, limpios]
    );
    olvidarNiveles();
    res.json({ dias_retencion: dias, niveles: limpios, borrados: await barrerLogs() });
  } catch (err) { falla(err, res, next); }
}

module.exports = { listar, registrarExito, eliminar, verParametros, guardarParametros };
