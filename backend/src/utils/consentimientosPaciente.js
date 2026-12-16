const { pool } = require('../config/db');
const { CONSENTIMIENTOS } = require('./textosLegales');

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

module.exports = { estadoConsentimientos };
