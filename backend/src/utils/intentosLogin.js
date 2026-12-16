const { pool } = require('../config/db');
const { ipCliente } = require('./logs');

// Limite de intentos fallidos al entrar (contrasena y codigo 2FA). En memoria,
// como los demas limites: se pierde al reiniciar el servidor.
//
// Tres topes a la vez, porque uno solo no alcanza:
// - cuenta desde una misma conexion: el caso normal. Al no contar solo la
//   cuenta, un tercero no puede dejar fuera a alguien fallando a proposito
//   desde otro lugar con pocos intentos.
// - cuenta desde cualquier conexion: un ataque repartido entre muchas.
// - conexion con cualquier cuenta: probar una clave comun en muchas cuentas.
//   Es alto porque una clinica entera sale por la misma conexion.
const ESPERA_MS = 15 * 60 * 1000;
const LIMITE_CUENTA_IP = 5;
const LIMITE_CUENTA = 20;
const LIMITE_IP = 30;
const AVISAR_DESDE = 2; // "te quedan 2 intentos"
const MAX_CLAVES = 10000;

const registros = new Map(); // clave -> { fallos, vence }

// En produccion se entra por Cloudflare, que pone esta cabecera y descarta la
// que mande el cliente; x-forwarded-for si se puede inventar.
const ipDe = (req) => String(req.headers['cf-connecting-ip'] || ipCliente(req));

function vigente(clave) {
  const r = registros.get(clave);
  if (r && r.vence <= Date.now()) { registros.delete(clave); return undefined; }
  return r;
}

function sumar({ clave, limite }) {
  const r = vigente(clave) || { fallos: 0, vence: Date.now() + ESPERA_MS };
  r.fallos += 1;
  if (r.fallos >= limite) r.vence = Date.now() + ESPERA_MS; // la espera completa, desde el ultimo
  registros.set(clave, r);
}

function restar({ clave }) {
  const r = vigente(clave);
  if (r && --r.fallos <= 0) registros.delete(clave);
}

function limpiar() {
  for (const clave of registros.keys()) vigente(clave);
  // Todavia llena: se sueltan las mas antiguas.
  for (const clave of registros.keys()) { if (registros.size < MAX_CLAVES) break; registros.delete(clave); }
}

const prefijo = (tipo, cuenta) => `${tipo}:${String(cuenta).trim().toLowerCase().slice(0, 254)}|`;

// tipo: 'clave' (cuenta = correo) o '2fa' (cuenta = id del usuario).
// El intento se cuenta ANTES de comprobar la clave y se devuelve si era buena:
// asi muchas peticiones simultaneas no pasan todas antes del primer fallo.
function iniciarIntento(req, tipo, cuenta) {
  const ip = ipDe(req);
  const topes = [
    { clave: `${prefijo(tipo, cuenta)}${ip}`, limite: LIMITE_CUENTA_IP },
    { clave: prefijo(tipo, cuenta), limite: LIMITE_CUENTA },
    { clave: `ip:${ip}`, limite: LIMITE_IP },
  ];
  const rechazar = (res) => {
    const vence = Math.max(...topes.map((t) => { const r = vigente(t.clave); return r && r.fallos >= t.limite ? r.vence : 0; }));
    const segundos = Math.max(1, Math.ceil((vence - Date.now()) / 1000));
    const minutos = Math.ceil(segundos / 60);
    res.set('Retry-After', String(segundos));
    return res.status(429).json({
      mensaje: `Demasiados intentos fallidos. Espera ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'} y vuelve a intentarlo.`,
    });
  };
  const restantes = () => Math.min(...topes.map((t) => t.limite - (vigente(t.clave)?.fallos || 0)));

  const agotado = restantes() <= 0;
  if (!agotado) {
    if (registros.size >= MAX_CLAVES) limpiar();
    topes.forEach(sumar);
  }
  return {
    agotado,
    rechazar,
    // Entro bien: se olvidan sus fallos desde esta conexion.
    exito() {
      topes.forEach(restar);
      registros.delete(topes[0].clave);
    },
    // No llego a comprobarse (ej. fallo la base de datos).
    cancelar() { topes.forEach(restar); },
    fallo(res, mensaje) {
      const quedan = restantes();
      if (quedan <= 0) return rechazar(res);
      const aviso = quedan <= AVISAR_DESDE ? `. Te ${quedan === 1 ? 'queda 1 intento' : `quedan ${quedan} intentos`}` : '';
      return res.status(401).json({ mensaje: mensaje + aviso });
    },
  };
}

// Al restablecer la contrasena o desbloquear a la persona: que pueda entrar ya.
async function olvidarIntentos(usuarioId) {
  const { rows } = await pool.query('select email from usuarios where id = $1', [usuarioId]);
  const prefijos = [prefijo('2fa', usuarioId), ...(rows[0] ? [prefijo('clave', rows[0].email)] : [])];
  for (const clave of registros.keys()) if (prefijos.some((p) => clave.startsWith(p))) registros.delete(clave);
}

module.exports = { iniciarIntento, olvidarIntentos };
