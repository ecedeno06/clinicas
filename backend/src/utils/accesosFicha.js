const { pool } = require('../config/db');
const { ipDe } = require('./intentosLogin');

// Quien consulto los datos de salud de que paciente (tabla accesos_ficha). Se
// usa como middleware en las rutas GET que los entregan. Igual que los logs,
// registrar nunca demora ni rompe la consulta.

// Mirar lo mismo varias veces seguidas (ej. al cambiar de pestana) es un solo acceso.
const REPETIDO_MIN = 10;

// Postgres: la tabla no existe (falta aplicar la migracion 067).
const TABLA_INEXISTENTE = '42P01';
let avisado = false;

// $4 es el paciente o la cita, segun `por`. La cita tiene que ser de un
// paciente de la clinica: si no lo es, la ruta no entrego nada.
const PACIENTE = {
  paciente: '$4::uuid',
  cita: `(select c.paciente_id from citas c where c.id = $4::uuid
          and exists (select 1 from pacientes_empresas pe where pe.paciente_id = c.paciente_id and pe.empresa_id = $1))`,
};

async function guardar(req, recurso, por, id, total, empresaId = req.empresaId) {
  await pool.query(
    `with p as (select ${PACIENTE[por]} as id)
     insert into accesos_ficha (empresa_id, usuario_id, usuario_nombre, rol, paciente_id, recurso, total, ip)
     select $1, $2, $3, $5, p.id, $6, $7, $8 from p
     where (p.id is not null or $7::int is not null)
       and not exists (
         select 1 from accesos_ficha a
         where a.usuario_id = $2 and a.empresa_id = $1 and a.recurso = $6
           and a.paciente_id is not distinct from p.id
           and a.created_at > now() - interval '${REPETIDO_MIN} minutes')`,
    [empresaId, req.usuario.id, String(req.usuario.nombre || req.usuario.email || '').slice(0, 200), id, req.usuario.rol || null, recurso, total ?? null, ipDe(req) || null]
  );
}

function avisarFallo(err) {
  if (err.code !== TABLA_INEXISTENTE) return console.error('[Accesos] No se pudo guardar:', err.message);
  if (!avisado) console.warn('[Accesos] Falta aplicar la migracion 067: no se esta guardando quien consulta las fichas.');
  avisado = true;
}

// Una lista con pacientes de varias clinicas: cada una ve el acceso a los suyos.
// porClinica: Map empresa_id -> cuantos pacientes.
function registrarListaPorClinica(req, recurso, porClinica) {
  Promise.all([...porClinica].map(([empresaId, total]) => guardar(req, recurso, 'paciente', null, total, empresaId))).catch(avisarFallo);
}

// La ficha de un paciente con datos de varias clinicas: queda en cada una.
function registrarPacienteEnClinicas(req, recurso, pacienteId, empresas) {
  Promise.all(empresas.map((e) => guardar(req, recurso, 'paciente', pacienteId, null, e))).catch(avisarFallo);
}

// por: 'paciente' (req.params.id) o 'cita' (req.params.citaId). El controller
// puede indicarlo en res.locals.accesoFicha = { pacienteId } o { total }; con
// false no hubo nada que registrar.
function registrarAcceso(recurso, por = 'paciente') {
  return (req, res, next) => {
    res.on('finish', () => {
      const dato = res.locals.accesoFicha;
      // 304: el navegador ya lo tenia guardado, pero lo esta mirando otra vez.
      if (![200, 304].includes(res.statusCode) || dato === false) return;
      const id = dato ? dato.pacienteId ?? null : por === 'cita' ? req.params.citaId : req.params.id;
      guardar(req, recurso, dato ? 'paciente' : por, id, dato?.total).catch(avisarFallo);
    });
    next();
  };
}

module.exports = { registrarAcceso, registrarListaPorClinica, registrarPacienteEnClinicas };
