const { pool } = require('../config/db');
const { VIGENTES } = require('../utils/intentosLogin');

// Intentos de ingreso (solo super-admin): topes, espera y quien esta esperando.

const CAMPOS = { intentos_cuenta: [3, 20], intentos_cuenta_total: [5, 200], intentos_conexion: [10, 500], espera_minutos: [0, 1440] };
const COLUMNAS = Object.keys(CAMPOS).join(', ');

// GET /api/seguridad/intentos -- { parametros, bloqueados }
// hasta nulo = indefinido. Una fila por cuenta (o conexion), aunque falle desde varios lugares.
async function obtener(req, res, next) {
  try {
    const [{ rows: parametros }, { rows: bloqueados }] = await Promise.all([
      pool.query(`select ${COLUMNAS} from parametros_login where id = 1`),
      pool.query(
        `select b.tipo, coalesce(b.cuenta, b.ip) as cuenta, max(b.fallos) as fallos, nullif(max(b.vence), 'infinity') as hasta,
                u.nombre, u.email, array_remove(array_agg(distinct b.ip), null) as conexiones
         from ${VIGENTES} b
         left join usuarios u on (b.tipo = 'clave' and lower(u.email) = b.cuenta) or (b.tipo = '2fa' and u.id::text = b.cuenta)
         group by b.tipo, coalesce(b.cuenta, b.ip), u.nombre, u.email
         order by max(b.vence) desc limit 500`
      ),
    ]);
    res.json({ parametros: parametros[0], bloqueados });
  } catch (err) { next(err); }
}

// PUT /api/seguridad/intentos { intentos_cuenta, intentos_cuenta_total, intentos_conexion, espera_minutos }
async function actualizar(req, res, next) {
  try {
    const b = req.body || {};
    for (const [campo, [min, max]] of Object.entries(CAMPOS)) {
      if (!Number.isInteger(b[campo]) || b[campo] < min || b[campo] > max) {
        return res.status(400).json({ mensaje: `${campo} debe ser un número entero de ${min} a ${max}` });
      }
    }
    if (b.intentos_cuenta_total < b.intentos_cuenta) {
      return res.status(400).json({ mensaje: 'El tope desde cualquier conexión no puede ser menor que el de una misma conexión' });
    }
    const { rows } = await pool.query(
      `update parametros_login set intentos_cuenta = $1, intentos_cuenta_total = $2, intentos_conexion = $3, espera_minutos = $4, updated_at = now()
       where id = 1 returning ${COLUMNAS}`,
      Object.keys(CAMPOS).map((c) => b[c])
    );
    // Si la espera se acorta, tambien para quien ya esta esperando.
    if (b.espera_minutos) await pool.query('update intentos_login set vence = now() + make_interval(mins => $1::int) where vence > now() + make_interval(mins => $1::int)', [b.espera_minutos]);
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// POST /api/seguridad/intentos/desbloquear { tipo, cuenta } -- como vienen en la lista.
async function desbloquear(req, res, next) {
  try {
    const { tipo, cuenta } = req.body || {};
    if (!['clave', '2fa', 'conexion'].includes(tipo) || typeof cuenta !== 'string') return res.status(400).json({ mensaje: 'tipo y cuenta son requeridos' });
    await pool.query('delete from intentos_login where tipo = $1 and coalesce(cuenta, ip) = $2', [tipo, cuenta]);
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = { obtener, actualizar, desbloquear };
