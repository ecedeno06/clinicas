const { pool } = require('../config/db');
const { ADMITE_VIDEO, FALTAN, permisoParaEntrar, estadoSala } = require('../utils/videollamada');
const { estadoConsentimientos, autorizar } = require('../utils/consentimientosPaciente');
const { MAX_INTENTOS, avisoIntentos } = require('../utils/tokenEnlace');

// El paciente entra a su videollamada desde el enlace que recibio, sin cuenta.
// Todo es publico: cada paso vuelve a comprobar el enlace y la fecha de
// nacimiento. Nunca responde 401: no hay sesion que renovar.

const NO_SIRVE = 'Este enlace ya no está disponible: la consulta terminó, se canceló o el enlace cambió. Si lo necesitas, comunícate con tu clínica.';
const BLOQUEADO = 'Demasiados intentos. Pídele un enlace nuevo a tu clínica.';

// Deja la cita en req.cita si el enlace sirve y la fecha coincide.
async function validar(req, res, next) {
  try {
    const { token, fecha_nacimiento } = req.body || {};
    if (typeof token !== 'string' || !token) return res.status(404).json({ mensaje: NO_SIRVE });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha_nacimiento))) return res.status(400).json({ mensaje: 'Escribe tu fecha de nacimiento' });

    // El intento se cuenta antes de comparar: muchos a la vez tampoco pasan del tope.
    const { rows: [c] } = await pool.query(
      `update enlaces_video ev set intentos = least(ev.intentos + 1, ${MAX_INTENTOS + 1})
       from citas c
       join sucursales s on s.id = c.sucursal_id
       join pacientes p on p.id = c.paciente_id
       where ev.cita_id = c.id and ev.token = $1 and ${ADMITE_VIDEO}
       returning ev.intentos, c.id, c.paciente_id, p.nombre as paciente_nombre,
                 coalesce(to_char(p.fecha_nacimiento, 'YYYY-MM-DD') = $2, false) as coincide`,
      [token, fecha_nacimiento]
    );
    if (!c) return res.status(404).json({ mensaje: NO_SIRVE });
    if (c.intentos > MAX_INTENTOS || (!c.coincide && c.intentos === MAX_INTENTOS)) return res.status(404).json({ mensaje: BLOQUEADO });
    if (!c.coincide) return res.status(400).json({ mensaje: avisoIntentos(c.intentos) });

    await pool.query('update enlaces_video set intentos = 0, abierto_en = coalesce(abierto_en, now()) where cita_id = $1', [c.id]);
    res.set('Cache-Control', 'no-store');
    req.cita = c;
    next();
  } catch (err) { next(err); }
}

// Lo que le falta autorizar, con su texto; null si ya esta.
async function porAutorizar(pacienteId) {
  const t = (await estadoConsentimientos(pacienteId, true)).find((x) => x.documento === 'telemedicina');
  return t && t.estado !== 'autorizado' ? { version: t.version, contenido: t.contenido } : null;
}

// POST /api/videollamada-paciente/ver  { token, fecha_nacimiento }
async function ver(req, res, next) {
  try {
    const { rows: [d] } = await pool.query(
      `select c.fecha, c.hora_inicio, d.nombre as doctor_nombre, e.nombre as empresa_nombre, e.logo as empresa_logo, ${FALTAN} as faltan_segundos
       from citas c
       join doctores d on d.id = c.doctor_id
       join empresas e on e.id = c.empresa_id
       join sucursales s on s.id = c.sucursal_id
       where c.id = $1`,
      [req.cita.id]
    );
    res.json({ ...d, paciente_nombre: req.cita.paciente_nombre, autorizacion: await porAutorizar(req.cita.paciente_id) });
  } catch (err) { next(err); }
}

// POST /api/videollamada-paciente/autorizar  { token, fecha_nacimiento, version }
async function autorizarConsulta(req, res, next) {
  try {
    const rechazo = await autorizar(req, req.cita.paciente_id, null, 'telemedicina', req.body.version);
    if (rechazo) return res.status(rechazo.estado).json({ mensaje: rechazo.mensaje });
    res.status(204).send();
  } catch (err) { next(err); }
}

// POST /api/videollamada-paciente/entrar  { token, fecha_nacimiento }
async function entrar(req, res, next) {
  try {
    if (await porAutorizar(req.cita.paciente_id)) {
      return res.status(403).json({ mensaje: 'Antes de entrar, autoriza la consulta a distancia.' });
    }
    const { estado, cuerpo } = await permisoParaEntrar(req.cita.id, 'paciente', { nombre: req.cita.paciente_nombre });
    res.status(estado).json(cuerpo);
  } catch (err) { next(err); }
}

// POST /api/videollamada-paciente/estado  { token }
// Se consulta durante la llamada; solo dice si la cita sigue activa.
async function estado(req, res, next) {
  try {
    const { rows: [ev] } = await pool.query('select cita_id from enlaces_video where token = $1', [String(req.body?.token)]);
    res.json(ev ? await estadoSala(ev.cita_id) : { activa: false, estado: null });
  } catch (err) { next(err); }
}

module.exports = { validar, ver, autorizarConsulta, entrar, estado };
