const { pool } = require('../config/db');
const { enviarCorreo, escaparHtml } = require('../utils/correo');
const { motivoSinVideo } = require('../utils/videollamada');
const { crearPagina, COINCIDENCIAS } = require('../utils/solicitudesCita');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ESTADOS = ['pendiente', 'aceptada', 'rechazada'];
const MAXIMO = 200;
const YA_ATENDIDA = 'Esta solicitud ya fue atendida. Actualiza la lista.';

// fecha_* como texto: pg las devolveria como Date, corridas por la zona horaria.
const CAMPOS = `s.id, s.nombre, s.identificacion, to_char(s.fecha_nacimiento, 'YYYY-MM-DD') as fecha_nacimiento, s.responsable, s.telefono,
  s.acepta_whatsapp, s.email, s.especialidad_id, e.nombre as especialidad_nombre, s.motivo, to_char(s.fecha_preferida, 'YYYY-MM-DD') as fecha_preferida,
  s.jornada, s.modalidad, s.direccion, s.estado, s.verificada_en, s.paciente_id, p.nombre as paciente_nombre, s.motivo_rechazo, s.atendida_en, u.nombre as atendida_por_nombre,
  to_char(c.fecha, 'YYYY-MM-DD') as cita_fecha, c.hora_inicio as cita_hora`;
const DESDE = `from solicitudes_cita s
  left join especialidades e on e.id = s.especialidad_id
  left join pacientes p on p.id = s.paciente_id
  left join usuarios u on u.id = s.atendida_por
  left join citas c on c.id = s.cita_id`;

const idValido = (req, res, next) => (UUID.test(req.params.id) ? next() : res.status(404).json({ mensaje: 'Solicitud no encontrada' }));

// GET /api/solicitudes?estado=pendiente -- las sin verificar no se muestran.
async function listar(req, res, next) {
  try {
    const estado = ESTADOS.includes(req.query.estado) ? req.query.estado : 'pendiente';
    const { rows } = await pool.query(
      `select ${CAMPOS}, case when s.estado = 'pendiente' and s.paciente_id is null then ${COINCIDENCIAS} else '[]'::json end as coincidencias
       ${DESDE} where s.empresa_id = $1 and s.estado = $2
       order by ${estado === 'pendiente' ? 's.verificada_en' : 's.atendida_en desc'} limit ${MAXIMO}`,
      [req.empresaId, estado]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

// GET /api/solicitudes/:id
async function obtener(req, res, next) {
  try {
    const { rows } = await pool.query(`select ${CAMPOS} ${DESDE} where s.id = $1 and s.empresa_id = $2 and s.estado <> 'sin_verificar'`, [req.params.id, req.empresaId]);
    if (!rows[0]) return res.status(404).json({ mensaje: 'Solicitud no encontrada' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// POST /api/solicitudes/:id/paciente  { paciente_id? }
// Primer paso para aceptarla: la ficha. Con paciente_id usa una de las
// coincidencias, sin cambiarle ningun dato; sin el, crea una nueva. La solicitud
// queda aceptada al crear la cita (citas.controller.js#crear, solicitud_id).
async function prepararPaciente(req, res, next) {
  const elegido = req.body?.paciente_id || null;
  const client = await pool.connect();
  try {
    await client.query('begin');
    const no = async (estado, mensaje) => { await client.query('rollback'); res.status(estado).json({ mensaje }); };

    const { rows: [s] } = await client.query('select * from solicitudes_cita where id = $1 and empresa_id = $2 for update', [req.params.id, req.empresaId]);
    if (!s) return await no(404, 'Solicitud no encontrada');
    if (s.estado !== 'pendiente') return await no(409, YA_ATENDIDA);

    let pacienteId = s.paciente_id;
    if (!pacienteId) {
      const { rows: [{ lista }] } = await client.query(`select ${COINCIDENCIAS} as lista from solicitudes_cita s where s.id = $1`, [s.id]);
      if (elegido) {
        if (!lista.some((p) => p.id === elegido)) return await no(400, 'Esa ficha no coincide con la solicitud');
        pacienteId = elegido;
      } else {
        if (lista.some((p) => p.exacta)) return await no(409, 'Ya hay una ficha con esa cédula: usa esa en lugar de crear otra');
        const { rows: [p] } = await client.query(
          `insert into pacientes (nombre, identificacion, fecha_nacimiento, telefono, acepta_whatsapp, email)
           select nombre, identificacion, fecha_nacimiento, telefono, acepta_whatsapp, email from solicitudes_cita where id = $1 returning id`,
          [s.id]
        );
        pacienteId = p.id;
        if (s.responsable) {
          await client.query('insert into familiares_paciente (paciente_id, nombre, telefono, acepta_whatsapp) values ($1, $2, $3, $4)', [pacienteId, s.responsable, s.telefono, s.acepta_whatsapp]);
        }
      }
      await client.query('update solicitudes_cita set paciente_id = $2 where id = $1', [s.id, pacienteId]);
    }
    await client.query(
      `insert into pacientes_empresas (paciente_id, empresa_id) values ($1, $2)
       on conflict (paciente_id, empresa_id) do update set activo = true`,
      [pacienteId, req.empresaId]
    );
    await client.query('commit');
    res.json({ paciente_id: pacienteId });
  } catch (err) {
    await client.query('rollback').catch(() => {});
    if (err.code === '23505') return res.status(409).json({ mensaje: 'Ya hay una ficha con esa cédula. Actualiza la lista y usa esa.' });
    next(err);
  } finally { client.release(); }
}

// POST /api/solicitudes/:id/rechazar  { motivo } -- el motivo le llega por correo.
async function rechazar(req, res, next) {
  try {
    const motivo = String(req.body?.motivo || '').trim().slice(0, 500);
    if (motivo.length < 3) return res.status(400).json({ mensaje: 'Escribe el motivo: se lo enviamos a la persona' });
    const { rows: [s] } = await pool.query(
      `update solicitudes_cita s set estado = 'rechazada', motivo_rechazo = $3, atendida_por = $4, atendida_en = now()
       from empresas e where s.id = $1 and s.empresa_id = $2 and s.estado = 'pendiente' and e.id = s.empresa_id
       returning s.email, e.nombre as clinica, e.telefono`,
      [req.params.id, req.empresaId, motivo, req.usuario.id]
    );
    if (!s) return res.status(409).json({ mensaje: YA_ATENDIDA });

    const lineas = [`Recibimos tu solicitud de cita en ${s.clinica}, pero no podemos dártela.`, `Motivo: ${motivo}`, s.telefono ? `Si tienes dudas, llámanos: ${s.telefono}` : ''].filter(Boolean);
    let avisada = true;
    try {
      await enviarCorreo({ destinatario: s.email, asunto: `Tu solicitud de cita - ${s.clinica}`, texto: lineas.join('\n\n'), html: lineas.map((l) => `<p>${escaparHtml(l)}</p>`).join('') });
    } catch (err) {
      avisada = false;
      console.error('[Solicitudes] No se aviso el rechazo:', err.message);
    }
    res.json({ avisada });
  } catch (err) { next(err); }
}

// ---------- La pagina publica de la clinica ----------

const paginaDe = async (empresaId) => (await pool.query('select codigo, activa from paginas_solicitud where empresa_id = $1', [empresaId])).rows[0];

// GET /api/solicitudes/pagina -- motivo: por que no puede estar publicada, o null.
async function verPagina(req, res, next) {
  try {
    const p = await paginaDe(req.empresaId);
    res.json({ codigo: p?.codigo ?? null, activa: !!p?.activa, motivo: await motivoSinVideo() });
  } catch (err) { next(err); }
}

// PUT /api/solicitudes/pagina  { activa }
async function guardarPagina(req, res, next) {
  try {
    const activa = req.body?.activa === true;
    const motivo = await motivoSinVideo();
    if (activa && motivo) return res.status(400).json({ mensaje: `No se puede activar la página. ${motivo}` });
    if (!(await paginaDe(req.empresaId))) await crearPagina(req.empresaId);
    const { rows: [p] } = await pool.query('update paginas_solicitud set activa = $2 where empresa_id = $1 returning codigo, activa', [req.empresaId, activa]);
    res.json({ ...p, motivo });
  } catch (err) { next(err); }
}

module.exports = { idValido, listar, obtener, prepararPaciente, rechazar, verPagina, guardarPagina };
