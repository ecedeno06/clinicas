const { pool } = require('../config/db');
const { CONSENTIMIENTOS } = require('./textosLegales');
const { ipDe } = require('./intentosLogin');

// Estado de cada autorizacion del paciente. Solo cuentan los textos ya
// publicados: mientras no lo esten no se le ofrecen.
// estado: 'autorizado' | 'sin_autorizar' | 'version_anterior' (hay que volver a pedirla).
async function estadoConsentimientos(pacienteId, conTexto = false) {
  const { rows: textos } = await pool.query(
    `select distinct on (documento) documento, version, contenido from textos_legales
     where documento = any($1) and estado = 'publicada' order by documento, publicado_en desc`,
    [CONSENTIMIENTOS]
  );
  if (!textos.length) return [];
  const { rows: dados } = await pool.query(
    'select documento, version, aceptado_en from consentimientos_paciente where paciente_id = $1 and revocado_en is null order by aceptado_en desc',
    [pacienteId]
  );
  return CONSENTIMIENTOS.filter((d) => textos.some((t) => t.documento === d)).map((documento) => {
    const texto = textos.find((t) => t.documento === documento);
    const suyos = dados.filter((x) => x.documento === documento);
    const vigente = suyos.find((x) => x.version === texto.version);
    return {
      documento,
      version: texto.version,
      estado: vigente ? 'autorizado' : suyos.length ? 'version_anterior' : 'sin_autorizar',
      aceptado_en: vigente?.aceptado_en ?? null,
      ...(conTexto && { contenido: texto.contenido }),
    };
  });
}

// Guarda la autorizacion del paciente. version: la que tuvo a la vista.
// usuarioId null: la dio desde el enlace de la videollamada, sin cuenta.
// Devuelve { estado, mensaje } si no se puede; null si quedo guardada.
async function autorizar(req, pacienteId, usuarioId, documento, version) {
  const actual = (await estadoConsentimientos(pacienteId)).find((c) => c.documento === documento);
  if (!actual) return { estado: 404, mensaje: 'Esa autorización todavía no está disponible' };
  if (actual.version !== version) return { estado: 409, mensaje: 'El texto cambió mientras lo leías: revísalo y autoriza de nuevo' };
  await pool.query(
    `insert into consentimientos_paciente (paciente_id, usuario_id, documento, version, ip, navegador) values ($1,$2,$3,$4,$5,$6)
     on conflict (paciente_id, documento, version) where revocado_en is null do nothing`,
    [pacienteId, usuarioId, documento, version, ipDe(req) || null, String(req.get('user-agent') || '').slice(0, 300) || null]
  );
  return null;
}

module.exports = { estadoConsentimientos, autorizar };
