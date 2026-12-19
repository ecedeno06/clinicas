const { pool } = require('../config/db');
const { ipDe } = require('../utils/intentosLogin');
const { ahoraComoTexto } = require('../utils/zonaHoraria');
const { versionesVigentes } = require('../utils/textosLegales');
const { motivoSinVideo } = require('../utils/videollamada');
const { MAX_INTENTOS } = require('../utils/tokenEnlace');
const { notificarSolicitud } = require('../utils/notificaciones');
const { VIGENCIA_MIN, nuevoCodigo, huella, enviarCodigo } = require('../utils/solicitudesCita');

// Pagina publica para pedir una cita por video o a domicilio sin ser paciente. Nunca dice si
// una cedula o un correo ya estan registrados. Sin 401: no hay sesion que renovar.

const NO_DISPONIBLE = 'Esta clínica no está recibiendo solicitudes de cita por aquí. Comunícate con ella directamente.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:".]{2,}$/;
const JORNADAS = ['manana', 'tarde', 'cualquiera'];
const MODALIDADES = ['virtual', 'domicilio'];
const DIAS_ADELANTE = 90;
const MAX_POR_CORREO = 5; // al dia
const MAX_POR_CLINICA = 200; // al dia: tope de correos que puede provocar un abuso
const MAX_ENVIOS = 3;
const ESPERA_REENVIO_S = 60;

// Middleware: la clinica de la pagina en req.clinica.
async function pagina(req, res, next) {
  try {
    const { rows: [e] } = await pool.query(
      `select e.id, e.nombre, e.logo, coalesce(e.telefono, (select s.telefono from sucursales s where s.empresa_id = e.id and s.activo and s.telefono is not null order by s.created_at limit 1)) as telefono
       from paginas_solicitud p join empresas e on e.id = p.empresa_id
       where p.codigo = $1 and p.activa and e.activo`,
      [String(req.params.codigo).toLowerCase()]
    );
    if (!e || (await motivoSinVideo())) return res.status(404).json({ mensaje: NO_DISPONIBLE });
    req.clinica = e;
    next();
  } catch (err) { next(err); }
}

const especialidadesDe = async (empresaId) => (await pool.query(
  `select e.id, e.nombre from especialidades e join especialidades_empresas ee on ee.especialidad_id = e.id
   where ee.empresa_id = $1 and ee.activo and e.activo order by e.nombre`,
  [empresaId]
)).rows;

// Tarifa mas baja por video y a domicilio entre los doctores activos, en
// general y por especialidad. La exacta se confirma con la cita.
async function tarifaDesde(empresaId, campo) {
  const activos = `de.empresa_id = $1 and de.activo and de.${campo} is not null`;
  const [{ rows: [general] }, { rows }] = await Promise.all([
    pool.query(`select min(de.${campo})::float8 as desde from doctores_empresas de where ${activos}`, [empresaId]),
    pool.query(
      `select des.especialidad_id, min(de.${campo})::float8 as desde
       from doctor_especialidades des join doctores_empresas de on de.doctor_id = des.doctor_id
       where ${activos} group by des.especialidad_id`,
      [empresaId]
    ),
  ]);
  return { desde: general.desde, por_especialidad: Object.fromEntries(rows.map((r) => [r.especialidad_id, r.desde])) };
}

const sumarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const fechaValida = (f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f)) && sumarDiasSeguro(f) === f;
const sumarDiasSeguro = (f) => { try { return sumarDias(f, 0); } catch { return null; } };

// GET /api/pedir-cita/:codigo
async function ver(req, res, next) {
  try {
    const { nombre, logo, telefono, id } = req.clinica;
    const hoy = ahoraComoTexto().slice(0, 10);
    res.json({ nombre, logo, telefono, especialidades: await especialidadesDe(id), desde: hoy, hasta: sumarDias(hoy, DIAS_ADELANTE), tarifas: { virtual: await tarifaDesde(id, 'precio_virtual'), domicilio: await tarifaDesde(id, 'precio_domicilio') } });
  } catch (err) { next(err); }
}

function esMenor(nacimiento, hoy) {
  const [a, m, d] = nacimiento.split('-');
  return `${Number(a) + 18}-${m}-${d}` > hoy;
}

// Datos limpios, o { error }.
function revisar(b, hoy) {
  const texto = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const d = {
    nombre: texto(b.nombre, 120),
    identificacion: texto(b.identificacion, 40).toUpperCase(),
    fecha_nacimiento: b.fecha_nacimiento,
    responsable: texto(b.responsable, 120) || null,
    telefono: texto(b.telefono, 30).replace(/\D/g, ''),
    acepta_whatsapp: b.acepta_whatsapp === true,
    email: texto(b.email, 200).toLowerCase(),
    especialidad_id: b.especialidad_id || null,
    motivo: typeof b.motivo === 'string' ? b.motivo.trim().slice(0, 500) : '',
    fecha_preferida: b.fecha_preferida,
    jornada: b.jornada,
    modalidad: b.modalidad,
    direccion: texto(b.direccion, 300) || null,
  };
  if (d.nombre.length < 3) return { error: 'Escribe el nombre completo' };
  if (d.identificacion.length < 4) return { error: 'Escribe la cédula o el pasaporte' };
  if (!fechaValida(d.fecha_nacimiento) || d.fecha_nacimiento > hoy || d.fecha_nacimiento < '1900-01-01') return { error: 'Revisa la fecha de nacimiento' };
  if (!esMenor(d.fecha_nacimiento, hoy)) d.responsable = null;
  else if (!d.responsable || d.responsable.length < 3) return { error: 'La cita es para un menor de edad: escribe el nombre de la persona responsable' };
  if (d.telefono.length < 7 || d.telefono.length > 15) return { error: 'Revisa el número de teléfono' };
  if (!EMAIL.test(d.email)) return { error: 'Revisa el correo' };
  if (d.motivo.length < 3) return { error: 'Cuéntanos el motivo de la consulta' };
  if (!fechaValida(d.fecha_preferida) || d.fecha_preferida < hoy || d.fecha_preferida > sumarDias(hoy, DIAS_ADELANTE)) return { error: 'Elige una fecha desde hoy y dentro de los próximos 3 meses' };
  if (!JORNADAS.includes(d.jornada)) return { error: 'Elige a qué hora prefieres la cita' };
  if (!MODALIDADES.includes(d.modalidad)) return { error: 'Elige si la consulta es por video o a domicilio' };
  if (d.modalidad !== 'domicilio') d.direccion = null;
  else if (!d.direccion || d.direccion.length < 5) return { error: 'Escribe la dirección o la zona donde quieres la visita' };
  if (b.acepta_privacidad !== true || b.datos_sensibles !== true) return { error: 'Para pedir la cita debes aceptar la política de privacidad y el uso de tus datos de salud' };
  return { d };
}

const FALLO_CORREO = 'No pudimos enviar el código a ese correo. Revisa que esté bien escrito e inténtalo de nuevo.';

// POST /api/pedir-cita/:codigo -- la guarda sin verificar y manda el codigo.
async function crear(req, res, next) {
  try {
    const { d, error } = revisar(req.body || {}, ahoraComoTexto().slice(0, 10));
    if (error) return res.status(400).json({ mensaje: error });
    if (d.especialidad_id && !(await especialidadesDe(req.clinica.id)).some((e) => e.id === d.especialidad_id)) return res.status(400).json({ mensaje: 'Elige una especialidad de la lista' });

    // Las que nadie confirmo no se conservan.
    await pool.query("delete from solicitudes_cita where estado = 'sin_verificar' and created_at < now() - interval '1 day'");
    const { rows: [n] } = await pool.query(
      `select count(*) filter (where email = $1)::int as correo, count(*) filter (where empresa_id = $2)::int as clinica
       from solicitudes_cita where created_at > now() - interval '1 day' and (email = $1 or empresa_id = $2)`,
      [d.email, req.clinica.id]
    );
    if (n.correo >= MAX_POR_CORREO || n.clinica >= MAX_POR_CLINICA) return res.status(429).json({ mensaje: 'Se alcanzó el máximo de solicitudes por hoy. Comunícate con la clínica directamente.' });

    const fila = { ...d, empresa_id: req.clinica.id, privacidad_version: (await versionesVigentes()).privacidad, ip: ipDe(req) || null, navegador: String(req.get('user-agent') || '').slice(0, 300) || null };
    const campos = Object.keys(fila);
    const { rows: [{ id }] } = await pool.query(
      `insert into solicitudes_cita (${campos.join(', ')}) values (${campos.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
      Object.values(fila)
    );
    try {
      await mandar(id, d.email, req.clinica.nombre);
    } catch (err) {
      console.error('[Solicitudes] No se envio el codigo:', err.message);
      await pool.query('delete from solicitudes_cita where id = $1', [id]);
      return res.status(502).json({ mensaje: FALLO_CORREO });
    }
    res.status(201).json({ id, email: d.email });
  } catch (err) { next(err); }
}

async function mandar(id, email, clinica) {
  const codigo = nuevoCodigo();
  await pool.query(
    'update solicitudes_cita set codigo_hash = $2, codigo_vence = now() + make_interval(mins => $3), codigo_enviado_en = now(), intentos = 0 where id = $1',
    [id, huella(id, codigo), VIGENCIA_MIN]
  );
  await enviarCodigo(email, codigo, clinica);
}

const SIN_SOLICITUD = 'Esta solicitud ya no está disponible. Llena el formulario de nuevo.';

// POST /api/pedir-cita/:codigo/reenviar  { id }
async function reenviar(req, res, next) {
  try {
    const id = String(req.body?.id);
    if (!UUID.test(id)) return res.status(404).json({ mensaje: SIN_SOLICITUD });
    // El envio se cuenta antes: dos a la vez no mandan dos correos.
    const { rows: [s] } = await pool.query(
      `update solicitudes_cita set envios = envios + 1, codigo_enviado_en = now()
       where id = $1 and empresa_id = $2 and estado = 'sin_verificar' and envios < ${MAX_ENVIOS} and codigo_enviado_en < now() - interval '${ESPERA_REENVIO_S} seconds' returning email`,
      [id, req.clinica.id]
    );
    if (!s) return res.status(409).json({ mensaje: 'No se puede enviar otro código ahora. Espera un minuto; si ya pediste varios, llena el formulario de nuevo.' });
    try {
      await mandar(id, s.email, req.clinica.nombre);
    } catch (err) {
      console.error('[Solicitudes] No se reenvio el codigo:', err.message);
      return res.status(502).json({ mensaje: FALLO_CORREO });
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
}

// POST /api/pedir-cita/:codigo/confirmar  { id, codigo }
async function confirmar(req, res, next) {
  try {
    const id = String(req.body?.id);
    const codigo = String(req.body?.codigo || '').replace(/\D/g, '');
    if (!UUID.test(id)) return res.status(404).json({ mensaje: SIN_SOLICITUD });
    if (codigo.length !== 6) return res.status(400).json({ mensaje: 'Escribe los 6 números del código' });

    // El intento se cuenta antes de comparar, como en enlacePaciente.js.
    const { rows: [s] } = await pool.query(
      `update solicitudes_cita set intentos = least(intentos + 1, ${MAX_INTENTOS + 1})
       where id = $1 and empresa_id = $2 and estado = 'sin_verificar'
       returning intentos, codigo_hash = $3 as coincide, codigo_vence > now() as vigente`,
      [id, req.clinica.id, huella(id, codigo)]
    );
    if (!s) return res.status(404).json({ mensaje: SIN_SOLICITUD });
    if (!s.vigente) return res.status(400).json({ mensaje: 'El código venció. Pide uno nuevo.' });
    if (s.intentos > MAX_INTENTOS) return res.status(400).json({ mensaje: 'Demasiados intentos. Pide un código nuevo.' });
    if (!s.coincide) return res.status(400).json({ mensaje: 'El código no es correcto. Revisa el último correo que te enviamos.' });

    const { rowCount } = await pool.query(
      "update solicitudes_cita set estado = 'pendiente', verificada_en = now(), codigo_hash = null where id = $1 and estado = 'sin_verificar'",
      [id]
    );
    if (rowCount) notificarSolicitud(id);
    res.json({ ok: true });
  } catch (err) { next(err); }
}

module.exports = { pagina, ver, crear, reenviar, confirmar };
