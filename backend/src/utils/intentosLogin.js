const { pool } = require('../config/db');
const { ipCliente } = require('./logs');

// Limite de intentos fallidos al entrar (contrasena y codigo 2FA). Los topes y
// la espera se editan en Intentos de ingreso (tabla parametros_login).
//
// Tres topes a la vez, porque uno solo no alcanza:
// - cuenta desde una misma conexion: el caso normal. Al no contar solo la
//   cuenta, un tercero no puede dejar fuera a alguien fallando a proposito
//   desde otro lugar con pocos intentos.
// - cuenta desde cualquier conexion: un ataque repartido entre muchas.
// - conexion con cualquier cuenta: probar una clave comun en muchas cuentas.
//   Es alto porque una clinica entera sale por la misma conexion.
const AVISAR_DESDE = 2; // "te quedan 2 intentos"
const LIMPIAR_CADA_MS = 60 * 60 * 1000;

const LIMITE = `case when i.tipo = 'conexion' then p.intentos_conexion when i.ip is null then p.intentos_cuenta_total else p.intentos_cuenta end`;
// Los que ahora mismo impiden entrar.
const VIGENTES = `(select i.*, ${LIMITE} as limite from intentos_login i cross join parametros_login p
  where i.vence > now() and i.fallos >= ${LIMITE})`;
// Hasta cuando espera la persona "u" de una consulta de usuarios, o null.
const INTENTOS_HASTA = `(select max(b.vence) from ${VIGENTES} b
  where (b.tipo = 'clave' and b.cuenta = lower(u.email)) or (b.tipo = '2fa' and b.cuenta = u.id::text))`;

// En produccion se entra por Cloudflare, que pone esta cabecera y descarta la
// que mande el cliente; x-forwarded-for si se puede inventar.
const ipDe = (req) => String(req.headers['cf-connecting-ip'] || ipCliente(req)).slice(0, 60);
const normalizar = (cuenta) => String(cuenta).trim().toLowerCase().slice(0, 254);

function textoEspera(segundos) {
  const minutos = Math.max(1, Math.ceil(segundos / 60));
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  const partes = [h && `${h} ${h === 1 ? 'hora' : 'horas'}`, m && `${m} ${m === 1 ? 'minuto' : 'minutos'}`];
  return partes.filter(Boolean).join(' y ');
}

let ultimaLimpieza = 0;
function limpiarVencidos() {
  if (Date.now() - ultimaLimpieza < LIMPIAR_CADA_MS) return;
  ultimaLimpieza = Date.now();
  pool.query('delete from intentos_login where clave in (select clave from intentos_login where vence < now() for update skip locked)')
    .catch((err) => console.error('[Login] No se pudieron borrar los intentos vencidos:', err.message));
}

// tipo: 'clave' (cuenta = correo) o '2fa' (cuenta = id del usuario).
// El intento se cuenta ANTES de comprobar la clave y se devuelve si era buena:
// asi muchas peticiones simultaneas no pasan todas antes del primer fallo.
async function iniciarIntento(req, tipo, cuentaCruda) {
  limpiarVencidos();
  const ip = ipDe(req);
  const cuenta = normalizar(cuentaCruda);
  const claves = [`${tipo}:${cuenta}|${ip}`, `${tipo}:${cuenta}|`, `conexion:${ip}`];
  // Al llegar al tope la espera corre completa desde ese ultimo fallo; los
  // intentos siguientes no la alargan.
  const { rows } = await pool.query(
    `insert into intentos_login as i (clave, tipo, cuenta, ip, fallos, vence)
     select v.clave, v.tipo, v.cuenta, v.ip, 1, now() + make_interval(mins => p.espera_minutos)
     from (values (1, $1::text, $4::text, $5::text, $6::text), (2, $2, $4, $5, null), (3, $3, 'conexion', null, $6)) as v(n, clave, tipo, cuenta, ip)
     cross join parametros_login p
     order by v.n
     on conflict (clave) do update set
       fallos = case when i.vence <= now() then 1 else i.fallos + 1 end,
       vence = case when i.vence <= now() or i.fallos + 1 = (select ${LIMITE} from parametros_login p) then excluded.vence else i.vence end
     returning i.clave, i.fallos, (select ${LIMITE} from parametros_login p) as limite, extract(epoch from i.vence - now())::float as segundos`,
    [...claves, tipo, cuenta, ip]
  );

  // De a una fila: solo el insert de arriba toma varias a la vez, siempre en el
  // mismo orden, y asi no hay interbloqueos.
  const restar = () => Promise.all(claves.map((c) => pool.query('update intentos_login set fallos = greatest(fallos - 1, 0) where clave = $1', [c])));
  const agotado = rows.some((r) => r.fallos > r.limite);
  if (agotado) await restar();

  const rechazar = (res) => {
    const segundos = Math.max(1, Math.ceil(Math.max(...rows.filter((r) => r.fallos >= r.limite).map((r) => r.segundos))));
    res.set('Retry-After', String(segundos));
    return res.status(429).json({ mensaje: `Demasiados intentos fallidos. Espera ${textoEspera(segundos)} y vuelve a intentarlo.` });
  };

  return {
    agotado,
    rechazar,
    // Entro bien: se olvidan sus fallos desde esta conexion.
    async exito() {
      await restar();
      await pool.query('delete from intentos_login where clave = $1', [claves[0]]);
    },
    // No llego a comprobarse (ej. fallo la base de datos).
    cancelar: () => restar().catch(() => {}),
    fallo(res, mensaje) {
      const quedan = Math.min(...rows.map((r) => r.limite - r.fallos));
      if (quedan <= 0) return rechazar(res);
      const aviso = quedan <= AVISAR_DESDE ? `. Te ${quedan === 1 ? 'queda 1 intento' : `quedan ${quedan} intentos`}` : '';
      return res.status(401).json({ mensaje: mensaje + aviso });
    },
  };
}

// Al restablecer la contrasena o desbloquear a la persona: que pueda entrar ya.
async function olvidarIntentos(usuarioId) {
  await pool.query(
    `delete from intentos_login i using usuarios u where u.id = $1
       and ((i.tipo = 'clave' and i.cuenta = lower(u.email)) or (i.tipo = '2fa' and i.cuenta = u.id::text))`,
    [usuarioId]
  );
}

module.exports = { VIGENTES, INTENTOS_HASTA, iniciarIntento, olvidarIntentos };
