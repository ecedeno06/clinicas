const { pool } = require('../config/db');

// Bitacora del sistema (tabla logs_sistema): errores del servidor,
// operaciones rechazadas y acciones exitosas. Se consulta en
// Configuracion > Logs (solo super-admin). Escribir un log nunca debe romper
// ni demorar la peticion: se dispara sin await y si falla solo va a consola.

const NIVELES = ['error', 'advertencia', 'exito'];
const DIAS_DEFECTO = 90;
const DIAS_MIN = 7;
const DIAS_MAX = 730;
const CADA_MS = 6 * 60 * 60 * 1000;
const CACHE_MS = 60 * 1000;

// Postgres: la tabla no existe (falta aplicar la migracion 062).
const TABLA_INEXISTENTE = '42P01';

// ---------- Que se puede guardar ----------

// Lista BLANCA de campos del body cuyo valor se guarda tal cual: solo datos
// operativos. Todo lo demas (diagnosticos, signos vitales, nombres, cedulas,
// contrasenas...) se reemplaza por su tipo y tamano, porque los logs los ve
// el super-admin de todas las clinicas y no son parte del expediente.
const CAMPOS_VISIBLES = new Set([
  'id', 'estado', 'fecha', 'fecha_inicio', 'fecha_fin', 'hora_inicio', 'hora_fin',
  'es_urgencia', 'es_domicilio', 'es_virtual', 'activo', 'rol', 'niveles', 'dias_retencion',
]);
const esVisible = (clave) => CAMPOS_VISIBLES.has(clave) || /_ids?$/.test(clave);
// De estos no se guarda ni el largo.
const SECRETO = /pass|secret|token|codigo|otp|pista|reto/i;
const MAX_TEXTO = 200;
const MAX_LISTA = 10;
const MAX_PROFUNDIDAD = 4;
const MAX_CAMPOS = 60;

function resumir(v, visible, nivel) {
  if (v === null || v === undefined || v === '') return v ?? null;
  if (Array.isArray(v)) {
    if (nivel >= MAX_PROFUNDIDAD) return `[lista de ${v.length}]`;
    const lista = v.slice(0, MAX_LISTA).map((x) => resumir(x, visible, nivel + 1));
    return v.length > MAX_LISTA ? [...lista, `[${v.length - MAX_LISTA} mas]`] : lista;
  }
  if (typeof v === 'object') {
    if (nivel >= MAX_PROFUNDIDAD) return '[objeto]';
    return Object.fromEntries(
      Object.entries(v).slice(0, MAX_CAMPOS).map(([k, x]) => [k, SECRETO.test(k) ? '[oculto]' : resumir(x, esVisible(k), nivel + 1)])
    );
  }
  if (!visible) return typeof v === 'string' ? `[texto, ${v.length} caracteres]` : `[${typeof v === 'number' ? 'numero' : 'si/no'}]`;
  return typeof v === 'string' ? v.slice(0, MAX_TEXTO) : v;
}

function sanitizarBody(body) {
  if (!body || typeof body !== 'object' || !Object.keys(body).length) return null;
  return resumir(body, false, 0);
}

// La ruta se guarda sin los valores del querystring (puede traer el nombre de
// un paciente o un correo) y con los tokens de un solo uso tapados.
function sanitizarRuta(originalUrl) {
  const [camino, consulta] = String(originalUrl || '').split('?');
  const limpio = camino
    .replace(/(\/consentimiento-datos\/)[^/]+/, '$1[token]')
    .split('/')
    .map((s) => (s.length > 40 ? '[token]' : s))
    .join('/');
  const claves = consulta ? [...new URLSearchParams(consulta).keys()].join(', ') : '';
  return (claves ? `${limpio} (filtros: ${claves})` : limpio).slice(0, 500);
}

// Algunos mensajes al usuario traen un correo o un nombre ("Ya existe una
// cuenta con el correo X, a nombre de "Y""): al log va sin ellos. En los
// errores las comillas se dejan, son de Postgres (columnas, restricciones).
function sanitizarMensaje(mensaje, nivel) {
  const sinCorreos = String(mensaje).replace(/[^\s@"<>]+@[^\s@"<>]+\.[a-z]{2,}/gi, '[correo]');
  if (nivel === 'error') return sinCorreos;
  return sinCorreos
    .replace(/a nombre de "[^"]*"|\("[^"]*"\)/g, (t) => (t.startsWith('(') ? '("[nombre]")' : 'a nombre de "[nombre]"'))
    .replace(/^.+(?= ya esta registrado en esta clinica)/, '[nombre]');
}

// ---------- Niveles elegidos y retencion ----------

let elegidos = { valor: NIVELES, hasta: 0 };

async function parametrosGuardados() {
  const { rows } = await pool.query('select dias_retencion, niveles from parametros_logs where id = 1');
  return rows[0] || { dias_retencion: DIAS_DEFECTO, niveles: NIVELES };
}

async function nivelesGuardados() {
  if (elegidos.hasta > Date.now()) return elegidos.valor;
  const { niveles } = await parametrosGuardados();
  elegidos = { valor: niveles, hasta: Date.now() + CACHE_MS };
  return niveles;
}

function olvidarNiveles() { elegidos.hasta = 0; }

async function guardarLog(log) {
  // Si no se puede leer el parametro se guarda igual: mejor un log de mas.
  const niveles = await nivelesGuardados().catch(() => NIVELES);
  if (!niveles.includes(log.nivel)) return;
  await pool.query(
    `insert into logs_sistema (nivel, mensaje, stack, codigo, metodo_http, ruta, status_http, empresa_id, usuario_id, ip, body)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [
      log.nivel, String(log.mensaje).slice(0, 2000), log.stack || null, log.codigo || null, log.metodo, log.ruta,
      log.status, log.empresaId || null, log.usuarioId || null, log.ip || null, log.body ? JSON.stringify(log.body) : null,
    ]
  );
}

let tablaAvisada = false;
function fallaLog(err) {
  if (err.code === TABLA_INEXISTENTE) {
    if (!tablaAvisada) console.warn('[Logs] Falta aplicar la migracion 062: no se estan guardando logs.');
    tablaAvisada = true;
    return;
  }
  console.error('[Logs] No se pudo guardar:', err.message);
}

// Detras del proxy del hosting req.ip es la del proxy.
const ipCliente = (req) => String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().replace(/^::ffff:/, '').slice(0, 60);

// ruta: solo para los exitos, que vienen de una pantalla y no de un endpoint.
function registrarLog(req, { nivel, mensaje, status, err, ruta, conBody = true }) {
  try {
    guardarLog({
      nivel,
      mensaje: sanitizarMensaje(mensaje || 'Error interno del servidor', nivel),
      stack: err?.stack,
      codigo: err?.code ? String(err.code) : null,
      metodo: ruta === undefined ? req.method : null,
      ruta: sanitizarRuta(ruta ?? req.originalUrl),
      status,
      empresaId: req.empresaId || req.usuario?.empresa_id,
      usuarioId: req.usuario?.id,
      ip: ipCliente(req),
      body: conBody ? sanitizarBody(req.body) : null,
    }).catch(fallaLog);
  } catch (e) {
    fallaLog(e);
  }
}

const corteRetencion = (dias) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

async function barrerLogs() {
  const { dias_retencion } = await parametrosGuardados();
  const { rowCount } = await pool.query('delete from logs_sistema where created_at < $1', [corteRetencion(dias_retencion)]);
  return rowCount;
}

// Borra los vencidos al arrancar y cada 6 horas.
function iniciarRetencionLogs() {
  const correr = () => barrerLogs()
    .then((n) => n && console.log(`[Logs] ${n} registro(s) vencido(s) borrado(s)`))
    .catch(fallaLog);
  correr();
  setInterval(correr, CADA_MS).unref();
}

module.exports = {
  NIVELES, DIAS_MIN, DIAS_MAX, TABLA_INEXISTENTE, registrarLog, ipCliente, sanitizarBody, sanitizarRuta, sanitizarMensaje,
  parametrosGuardados, olvidarNiveles, corteRetencion, barrerLogs, iniciarRetencionLogs,
};
