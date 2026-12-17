const crypto = require('crypto');
const { pool } = require('../config/db');

// Enlaces para que el paciente vea una receta o una orden de laboratorio sin
// entrar al portal (se le mandan por WhatsApp). El enlace solo no basta: pide
// la fecha de nacimiento, por si el mensaje le llega a otra persona.

const DIAS = 7;
const MAX_INTENTOS = 5;
const VIGENTE = `anulado_en is null and expira_en > now() and intentos < ${MAX_INTENTOS}`;
const NO_SIRVE = 'Este enlace venció o ya no está disponible. Pídele uno nuevo a tu clínica.';

const DOCUMENTOS = {
  receta: { tabla: 'recetas', columna: 'receta_id', nombre: 'Receta no encontrada' },
  orden: { tabla: 'ordenes_laboratorio', columna: 'orden_id', nombre: 'Orden de laboratorio no encontrada' },
};

// Corto y solo con letras y numeros, para que WhatsApp marque el enlace entero
// (80 bits al azar; ademas pide la fecha de nacimiento y admite 5 intentos).
const LETRAS = 'abcdefghijkmnpqrstuvwxyz23456789';
const nuevoToken = () => Array.from(crypto.randomBytes(16), (b) => LETRAS[b % 32]).join('');

const hashDe = (token) => crypto.createHash('sha256').update(token).digest('hex');
const CAMPOS = 'id, coalesce(receta_id, orden_id) as documento_id, expira_en, aperturas, abierto_en, created_at';

// POST /api/documentos-compartidos  { tipo: 'receta'|'orden', documento_id }
// Solo de la propia clinica. El enlace anterior del mismo documento se anula.
// Es la unica vez que se entrega el token.
async function crear(req, res, next) {
  const { tipo, documento_id } = req.body;
  const doc = typeof tipo === 'string' && Object.hasOwn(DOCUMENTOS, tipo) ? DOCUMENTOS[tipo] : null;
  if (!doc) return res.status(400).json({ mensaje: 'Tipo de documento no válido' });

  const client = await pool.connect();
  try {
    await client.query('begin');
    // for update: dos envios a la vez no dejan dos enlaces vigentes.
    const { rows: [d] } = await client.query(
      `select t.id, t.paciente_id, ${tipo === 'orden' ? 't.estado' : 'null'} as estado, p.fecha_nacimiento
       from ${doc.tabla} t join pacientes p on p.id = t.paciente_id
       where t.id = $1 and t.empresa_id = $2 for update of t`,
      [documento_id, req.empresaId]
    );
    const rechazo = !d ? [404, doc.nombre]
      : d.estado === 'cancelada' ? [409, 'Esta orden está cancelada.']
        : !d.fecha_nacimiento ? [409, 'El paciente no tiene fecha de nacimiento registrada, y hace falta para abrir el enlace. Agrégala en su ficha.']
          : null;
    if (rechazo) {
      await client.query('rollback');
      return res.status(rechazo[0]).json({ mensaje: rechazo[1] });
    }

    const token = nuevoToken();
    await client.query(`update documentos_compartidos set anulado_en = now() where ${doc.columna} = $1 and anulado_en is null`, [d.id]);
    const { rows } = await client.query(
      `insert into documentos_compartidos (empresa_id, paciente_id, ${doc.columna}, token_hash, creado_por, expira_en)
       values ($1, $2, $3, $4, $5, now() + interval '${DIAS} days') returning ${CAMPOS}`,
      [req.empresaId, d.paciente_id, d.id, hashDe(token), req.usuario.id]
    );
    await client.query('commit');
    res.status(201).json({ ...rows[0], token });
  } catch (err) {
    await client.query('rollback').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
}

// GET /api/documentos-compartidos?paciente_id=   Los enlaces vigentes.
async function listar(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select ${CAMPOS} from documentos_compartidos where empresa_id = $1 and paciente_id = $2 and ${VIGENTE}`,
      [req.empresaId, req.query.paciente_id || null]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

// DELETE /api/documentos-compartidos/:id
async function anular(req, res, next) {
  try {
    const { rowCount } = await pool.query(
      'update documentos_compartidos set anulado_en = now() where id = $1 and empresa_id = $2 and anulado_en is null',
      [req.params.id, req.empresaId]
    );
    if (!rowCount) return res.status(404).json({ mensaje: 'Enlace no encontrado' });
    res.status(204).send();
  } catch (err) { next(err); }
}

async function contenido(c) {
  if (c.receta_id) {
    const { rows: [r] } = await pool.query('select id, created_at, indicaciones_generales from recetas where id = $1', [c.receta_id]);
    const { rows: medicamentos } = await pool.query(
      'select medicamento, dosis, frecuencia, duracion, indicaciones from receta_medicamentos where receta_id = $1 order by orden, created_at',
      [c.receta_id]
    );
    return { receta: { ...r, medicamentos } };
  }
  const { rows: [o] } = await pool.query('select id, created_at, observaciones from ordenes_laboratorio where id = $1', [c.orden_id]);
  const { rows: examenes } = await pool.query(
    `select e.nombre_examen, e.valor_referencia, e.resultado, e.unidad, cat.nombre as categoria_nombre
     from orden_laboratorio_examenes e
     left join examenes_laboratorio_catalogo x on x.id = e.examen_id
     left join categorias_examenes_laboratorio cat on cat.id = x.categoria_id
     where e.orden_id = $1 order by e.orden, e.created_at`,
    [c.orden_id]
  );
  return { orden: { ...o, examenes } };
}

// POST /api/documentos-compartidos/ver  { token, fecha_nacimiento }   Publico.
// Nunca responde 401: no hay sesion que renovar.
async function ver(req, res, next) {
  try {
    const { token, fecha_nacimiento } = req.body;
    if (typeof token !== 'string' || !token) return res.status(404).json({ mensaje: NO_SIRVE });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha_nacimiento))) return res.status(400).json({ mensaje: 'Escribe tu fecha de nacimiento' });

    // El intento se cuenta antes de comparar: muchos a la vez tampoco pasan del tope.
    const { rows: [c] } = await pool.query(
      `update documentos_compartidos set intentos = intentos + 1 where token_hash = $1 and ${VIGENTE} returning *`,
      [hashDe(token)]
    );
    if (!c) return res.status(404).json({ mensaje: NO_SIRVE });

    const { rows: [d] } = await pool.query(
      `select p.nombre as paciente_nombre, to_char(p.fecha_nacimiento, 'YYYY-MM-DD') = $2 as coincide,
              e.nombre as empresa_nombre, e.logo as empresa_logo, dr.nombre as doctor_nombre, ci.fecha as fecha_cita
       from documentos_compartidos x
       join pacientes p on p.id = x.paciente_id
       join empresas e on e.id = x.empresa_id
       left join recetas r on r.id = x.receta_id
       left join ordenes_laboratorio o on o.id = x.orden_id
       join doctores dr on dr.id = coalesce(r.doctor_id, o.doctor_id)
       join citas ci on ci.id = coalesce(r.cita_id, o.cita_id)
       where x.id = $1`,
      [c.id, fecha_nacimiento]
    );
    if (!d.coincide) {
      const quedan = MAX_INTENTOS - c.intentos;
      return quedan > 0
        ? res.status(400).json({ mensaje: `La fecha no coincide. Te ${quedan === 1 ? 'queda 1 intento' : `quedan ${quedan} intentos`}.` })
        : res.status(404).json({ mensaje: 'Demasiados intentos. Pídele un enlace nuevo a tu clínica.' });
    }

    await pool.query(
      'update documentos_compartidos set intentos = 0, aperturas = aperturas + 1, abierto_en = coalesce(abierto_en, now()) where id = $1',
      [c.id]
    );
    const { coincide, ...datos } = d;
    res.set('Cache-Control', 'no-store').json({ ...datos, expira_en: c.expira_en, ...(await contenido(c)) });
  } catch (err) { next(err); }
}

module.exports = { crear, listar, anular, ver };
