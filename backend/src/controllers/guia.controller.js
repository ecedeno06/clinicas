const { pool } = require('../config/db');

// Pasos de la Guia de usuario que la sesion ya hizo. $1 = usuario, $2 = clinica
// activa (null para el paciente). Solo si/no, nunca datos.
const DE_LA_CUENTA = {
  foto: "select coalesce(avatar, '') <> '' as ok from usuarios where id = $1",
  dos_pasos: 'select two_factor_enabled as ok from usuarios where id = $1',
};
const existe = (sql) => `select exists (${sql}) as ok`;
const DE_LA_CLINICA = {
  sucursal: existe('select 1 from sucursales where empresa_id = $2 and activo'),
  especialidad: existe('select 1 from especialidades_empresas where empresa_id = $2 and activo union all select 1 from especialidades where empresa_id = $2'),
  doctor: existe('select 1 from doctores_empresas where empresa_id = $2 and activo'),
  horario: existe('select 1 from doctor_horarios h join sucursales s on s.id = h.sucursal_id where s.empresa_id = $2 and h.activo'),
  // Alguien mas que uno mismo con acceso de personal.
  usuario: existe("select 1 from usuarios_empresas_rol where empresa_id = $2 and rol <> 'paciente' and usuario_id <> $1"),
  paciente: existe('select 1 from pacientes_empresas where empresa_id = $2'),
  portal: existe("select 1 from usuarios_empresas_rol where empresa_id = $2 and rol = 'paciente'"),
  cita: existe('select 1 from citas where empresa_id = $2'),
  signos: existe('select 1 from signos_vitales where empresa_id = $2'),
  consulta: existe('select 1 from historias_clinicas where empresa_id = $2'),
  receta: existe('select 1 from recetas where empresa_id = $2'),
  laboratorio: existe('select 1 from ordenes_laboratorio where empresa_id = $2'),
  campana: existe('select 1 from campanas where empresa_id = $2'),
};
const MI_DOCTOR = '(select id from doctores where usuario_id = $1)';
const DEL_DOCTOR = {
  horario: existe(`select 1 from doctor_horarios where doctor_id in ${MI_DOCTOR} and activo`),
  cita: existe(`select 1 from citas where empresa_id = $2 and doctor_id in ${MI_DOCTOR}`),
  signos: existe(`select 1 from signos_vitales sv join citas c on c.id = sv.cita_id where sv.empresa_id = $2 and c.doctor_id in ${MI_DOCTOR}`),
  consulta: existe(`select 1 from historias_clinicas where empresa_id = $2 and doctor_id in ${MI_DOCTOR}`),
  receta: existe(`select 1 from recetas where empresa_id = $2 and doctor_id in ${MI_DOCTOR}`),
  laboratorio: existe(`select 1 from ordenes_laboratorio where empresa_id = $2 and doctor_id in ${MI_DOCTOR}`),
};
const DEL_PACIENTE = {
  mi_perfil: "select coalesce(telefono, '') <> '' and fecha_nacimiento is not null as ok from pacientes where usuario_id = $1",
  mi_familiar: existe('select 1 from familiares_paciente f join pacientes p on p.id = f.paciente_id where p.usuario_id = $1'),
};

// GET /api/guia/progreso -- { clave: true | false | null }. Cada consulta es
// independiente: si una falla, ese paso queda sin marca y las demas siguen.
async function progreso(req, res, next) {
  try {
    const { id, rol, empresa_id } = req.usuario;
    const consultas = {
      ...DE_LA_CUENTA,
      ...(rol === 'paciente' ? DEL_PACIENTE : rol === 'doctor' ? DEL_DOCTOR : empresa_id ? DE_LA_CLINICA : {}),
    };
    const pares = await Promise.all(Object.entries(consultas).map(([clave, sql]) =>
      // $1 y $2 van tambien fuera: Postgres exige que se use todo parametro enviado.
      pool.query(`select (${sql}) as ok, $1::uuid as yo, $2::uuid as clinica`, [id, empresa_id || null])
        .then(({ rows }) => [clave, !!rows[0]?.ok])
        .catch((err) => { console.error(`Guia: no se pudo calcular "${clave}":`, err.message); return [clave, null]; })));
    res.json(Object.fromEntries(pares));
  } catch (err) { next(err); }
}

module.exports = { progreso };
