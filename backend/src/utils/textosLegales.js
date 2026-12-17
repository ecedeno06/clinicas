const fs = require('fs');
const path = require('path');
const sanitizeHtml = require('sanitize-html');
const { pool } = require('../config/db');

// Terminos y politica de privacidad. La version vigente es la ultima publicada
// desde la pantalla "Terminos y privacidad"; mientras no haya ninguna, rige el
// texto inicial de src/legales/*.html con la version VERSION_INICIAL.
const DOCUMENTOS = ['terminos', 'privacidad'];
// Autorizaciones voluntarias del paciente (ver consentimientosPaciente.js). Se
// editan igual, pero nadie esta obligado a darlas y no rigen hasta publicarlas:
// src/legales trae solo un borrador para empezar.
// 'grabacion' esta oculta: las videollamadas no se graban. Agregarla aqui y en
// editor-legal.component.ts cuando exista esa funcion.
const CONSENTIMIENTOS = ['telemedicina'];
const VERSION_INICIAL = '2026-12-16';

const textoInicial = (documento) => fs.readFileSync(path.join(__dirname, '..', 'legales', `${documento}.html`), 'utf8');

async function vigente(documento) {
  const { rows } = await pool.query(
    `select version, contenido, publicado_en from textos_legales
     where documento = $1 and estado = 'publicada' order by publicado_en desc limit 1`,
    [documento]
  );
  return rows[0] || { version: CONSENTIMIENTOS.includes(documento) ? null : VERSION_INICIAL, contenido: textoInicial(documento), publicado_en: null };
}

// { terminos: '2026-12-16', privacidad: '...' }
async function versionesVigentes() {
  const { rows } = await pool.query(
    `select distinct on (documento) documento, version from textos_legales
     where estado = 'publicada' order by documento, publicado_en desc`
  );
  return Object.fromEntries(DOCUMENTOS.map((d) => [d, rows.find((r) => r.documento === d)?.version || VERSION_INICIAL]));
}

// La fecha de hoy en Panama; si ya se uso, .2, .3...
async function versionNueva(documento) {
  const hoy = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  const { rows } = await pool.query(
    `select version from textos_legales where documento = $1 and estado = 'publicada'`,
    [documento]
  );
  const usadas = new Set([VERSION_INICIAL, ...rows.map((r) => r.version)]);
  if (!usadas.has(hoy)) return hoy;
  let n = 2;
  while (usadas.has(`${hoy}.${n}`)) n++;
  return `${hoy}.${n}`;
}

// Se muestra en paginas publicas: solo etiquetas de documento, sin scripts,
// estilos ni eventos.
function sanitizar(html) {
  return sanitizeHtml(String(html ?? ''), {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'blockquote', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    allowedAttributes: { a: ['href'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
  }).trim();
}

module.exports = { DOCUMENTOS, CONSENTIMIENTOS, vigente, versionesVigentes, versionNueva, sanitizar, textoInicial };
