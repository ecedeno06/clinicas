const { pool } = require('../config/db');

// Estado de la cuenta y de la sesion, consultado en cada peticion para que
// bloquear, desactivar o cerrar una sesion tenga efecto sin esperar a que
// venza el access token. Se guarda unos segundos en memoria.
const CACHE_MS = 15 * 1000;
const MAX_CACHE = 2000;
const cache = new Map(); // `${usuarioId}:${sid}` -> { vigente, vence }

const BLOQUEADO = '(bloqueado_en is not null and (bloqueado_hasta is null or bloqueado_hasta > now()))';

async function sesionVigente(usuarioId, sid) {
  const clave = `${usuarioId}:${sid || ''}`;
  const guardado = cache.get(clave);
  if (guardado && guardado.vence > Date.now()) return guardado.vigente;
  const { rows } = await pool.query(
    `select activo and not ${BLOQUEADO} as cuenta, (select s.activo from sesiones s where s.id = $2::uuid) as sesion
     from usuarios where id = $1`,
    [usuarioId, sid || null]
  );
  // Sin sid: token parcial (eligiendo clinica) o emitido antes de este cambio.
  const vigente = !!rows[0]?.cuenta && (!sid || !!rows[0].sesion);
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(clave, { vigente, vence: Date.now() + CACHE_MS });
  return vigente;
}

function olvidarSesiones(usuarioId) {
  if (!usuarioId) return cache.clear();
  for (const clave of cache.keys()) if (clave.startsWith(`${usuarioId}:`)) cache.delete(clave);
}

// Cierra las sesiones abiertas de la persona; con empresaId y rol, solo las de
// esa clinica con ese rol.
async function cerrarSesionesDe(usuarioId, razon, { empresaId, rol } = {}) {
  await pool.query(
    `update sesiones set activo = false, razon_salida = $2,
       duracion_segundos = extract(epoch from (now() - created_at))::integer
     where usuario_id = $1 and activo = true
       and ($3::uuid is null or empresa_id = $3) and ($4::text is null or rol = $4)`,
    [usuarioId, razon, empresaId || null, rol || null]
  );
  olvidarSesiones(usuarioId);
}

// Mensaje si la cuenta esta bloqueada, o null.
async function mensajeBloqueo(usuarioId) {
  const { rows } = await pool.query(
    `select to_char(bloqueado_hasta at time zone 'America/Panama', 'DD/MM/YYYY "a las" HH24:MI') as hasta from usuarios where id = $1 and ${BLOQUEADO}`,
    [usuarioId]
  );
  if (!rows[0]) return null;
  return rows[0].hasta
    ? `Tu usuario está bloqueado hasta el ${rows[0].hasta} (hora de Panamá).`
    : 'Tu usuario está bloqueado. Contacta a un administrador de tu clínica.';
}

// El 2FA es obligatorio si lo exige la persona o el rol con el que entra.
async function estado2FA(usuarioId, rol) {
  const { rows } = await pool.query(
    `select u.two_factor_enabled as activo, u.exige_2fa or coalesce((select r.exige_2fa from roles r where r.codigo = $2), false) as exigido
     from usuarios u where u.id = $1`,
    [usuarioId, rol || null]
  );
  const exigido = !!rows[0]?.exigido;
  return { exigido, pendiente: exigido && !rows[0].activo };
}

module.exports = { BLOQUEADO, sesionVigente, olvidarSesiones, cerrarSesionesDe, mensajeBloqueo, estado2FA };
