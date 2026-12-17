const crypto = require('crypto');
const { pool } = require('../config/db');
const { enviarCorreo, escaparHtml } = require('./correo');

const VIGENCIA_MIN = 15;

const nuevoCodigo = () => String(crypto.randomInt(1000000)).padStart(6, '0');
const huella = (id, codigo) => crypto.createHmac('sha256', process.env.JWT_SECRET).update(`solicitud:${id}:${codigo}`).digest('hex');

// No lleva nada de lo que escribio quien pide la cita: el correo puede ser de
// otra persona, y serviria para mandarle textos a nombre de la clinica.
async function enviarCodigo(email, codigo, clinica) {
  const lineas = [
    `Tu código para pedir una cita en ${clinica} es:`,
    codigo,
    `Vence en ${VIGENCIA_MIN} minutos. Si no pediste una cita, ignora este correo.`,
  ];
  await enviarCorreo({
    destinatario: email,
    asunto: `Tu código para pedir una cita - ${clinica}`,
    texto: lineas.join('\n\n'),
    html: `<p>${escaparHtml(lineas[0])}</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${codigo}</p><p>${lineas[2]}</p>`,
  });
}

// La direccion de la pagina sale del nombre de la clinica, solo con letras y
// numeros para que WhatsApp la marque entera. No cambia si la clinica cambia de nombre.
async function crearPagina(empresaId) {
  const { rows: [e] } = await pool.query('select nombre from empresas where id = $1', [empresaId]);
  const base = e.nombre.normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toLowerCase().slice(0, 30) || 'clinica';
  for (let n = 1; ; n++) {
    const { rows } = await pool.query(
      'insert into paginas_solicitud (empresa_id, codigo) values ($1, $2) on conflict do nothing returning codigo, activa',
      [empresaId, n === 1 ? base : `${base}${n}`]
    );
    if (rows[0]) return rows[0];
    const { rows: ya } = await pool.query('select codigo, activa from paginas_solicitud where empresa_id = $1', [empresaId]);
    if (ya[0]) return ya[0];
  }
}

const digitos = (c) => `right(regexp_replace(coalesce(${c}, ''), '\\D', '', 'g'), 8)`;
const soloCedula = (c) => `regexp_replace(upper(${c}), '[^A-Z0-9]', '', 'g')`;

// Fichas que pueden ser de la misma persona que la solicitud "s". exacta: misma
// cedula, en toda la red (es unica). Las demas, solo entre los pacientes de la
// clinica: misma fecha de nacimiento y otro dato igual.
const COINCIDENCIAS = `(
  select coalesce(json_agg(json_build_object(
    'id', p.id, 'nombre', p.nombre, 'identificacion', p.identificacion, 'telefono', case when pe.id is not null then p.telefono end,
    'exacta', upper(trim(p.identificacion)) = s.identificacion, 'de_la_clinica', pe.id is not null,
    'nacimiento_igual', coalesce(p.fecha_nacimiento = s.fecha_nacimiento, false)
  ) order by (upper(trim(p.identificacion)) = s.identificacion) desc nulls last, p.nombre), '[]'::json)
  from pacientes p
  left join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = s.empresa_id
  where upper(trim(p.identificacion)) = s.identificacion
     or (pe.id is not null and p.fecha_nacimiento = s.fecha_nacimiento and (
          lower(p.email) = s.email
          or ${digitos('p.telefono')} = ${digitos('s.telefono')}
          or ${soloCedula('p.identificacion')} = ${soloCedula('s.identificacion')}))
)`;

// La cita ya se creo: la solicitud deja de estar pendiente.
const marcarAceptada = (solicitudId, citaId, usuarioId) => pool.query(
  "update solicitudes_cita set estado = 'aceptada', cita_id = $2, atendida_por = $3, atendida_en = now() where id = $1",
  [solicitudId, citaId, usuarioId]
);

module.exports = { VIGENCIA_MIN, nuevoCodigo, huella, enviarCodigo, crearPagina, COINCIDENCIAS, marcarAceptada };
