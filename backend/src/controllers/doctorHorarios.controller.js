const { pool } = require('../config/db');
const { resolverSucursal } = require('../utils/sucursales');
const { esFechaHoraPasada } = require('../utils/zonaHoraria');
const { citasFueraDeHorario, pasarAReagendar } = require('../utils/horarioDoctor');

const DURACION_SLOT_MINUTOS = 30;

function aMinutos(horaTexto) {
  const [h, m] = horaTexto.split(':').map(Number);
  return h * 60 + m;
}

function aTexto(minutos) {
  const h = Math.floor(minutos / 60).toString().padStart(2, '0');
  const m = (minutos % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

// Resta los intervalos ocupados de un bloque libre, devolviendo los
// sub-intervalos que quedan disponibles (puede partir el bloque en varios).
function restarOcupados(bloque, ocupados) {
  let libres = [{ inicio: bloque.inicio, fin: bloque.fin }];
  for (const ocupado of ocupados) {
    const siguiente = [];
    for (const libre of libres) {
      if (ocupado.fin <= libre.inicio || ocupado.inicio >= libre.fin) {
        siguiente.push(libre);
        continue;
      }
      if (ocupado.inicio > libre.inicio) siguiente.push({ inicio: libre.inicio, fin: ocupado.inicio });
      if (ocupado.fin < libre.fin) siguiente.push({ inicio: ocupado.fin, fin: libre.fin });
    }
    libres = siguiente;
  }
  return libres;
}

async function verificarDoctorDeLaEmpresa(doctorId, empresaId) {
  const { rows } = await pool.query('select 1 from doctores_empresas where doctor_id = $1 and empresa_id = $2', [doctorId, empresaId]);
  return !!rows[0];
}

// Un doctor desactivado en esta clinica (doctores_empresas.activo = false,
// ver doctores.controller.js#actualizar) no deberia poder sumar horario
// nuevo aca -- solo aplica a crear(), no a listar/disponibilidad (esos se
// dejan tal cual para no romper vistas de solo lectura/historicas).
async function doctorActivoEnEmpresa(doctorId, empresaId) {
  const { rows } = await pool.query(
    'select activo from doctores_empresas where doctor_id = $1 and empresa_id = $2',
    [doctorId, empresaId]
  );
  return !!rows[0]?.activo;
}

// El doctor puede tener varias especialidades, y una clinica solo usa las
// que tiene "activadas" (globales via especialidades_empresas, o alguna
// privada legado con empresa_id propio -- mismo criterio hibrido que
// especialidades.controller.js#listar). No tiene sentido agregarle un
// bloque de horario en una clinica donde ninguna de sus especialidades
// esta disponible para agendar (Citas/Campanas nunca lo ofreceria ahi).
async function tieneEspecialidadValidaEnEmpresa(doctorId, empresaId) {
  const { rows } = await pool.query(
    `select exists(
       select 1
       from doctor_especialidades de
       join especialidades e on e.id = de.especialidad_id
       where de.doctor_id = $1
         and (
           e.empresa_id = $2
           or exists(
             select 1 from especialidades_empresas ee
             where ee.especialidad_id = e.id and ee.empresa_id = $2 and ee.activo = true
           )
         )
     ) as existe`,
    [doctorId, empresaId]
  );
  return rows[0].existe;
}

// Resuelve el doctor_id vinculado a la cuenta logueada (si es una cuenta
// de doctor con acceso al sistema, ver doctores.usuario_id) -- null si no
// aplica (staff que no es tambien doctor, o doctor sin cuenta vinculada).
async function miDoctorId(usuarioId, db = pool) {
  const { rows } = await db.query('select id from doctores where usuario_id = $1', [usuarioId]);
  return rows[0]?.id || null;
}

// El doctor DUENO de la jornada la puede deshabilitar/eliminar sin
// importar la clinica (todas sus sedes, incluso las de otra clinica
// donde tambien trabaje). El resto del personal solo puede tocar la jornada
// si es de SU sucursal activa -- nunca la de otra clinica del mismo
// doctor. `horario` debe traer `sucursal_empresa_id` (ver listarPorDoctor).
async function puedeGestionarHorario(req, horario, db = pool) {
  const propioId = await miDoctorId(req.usuario.id, db);
  if (propioId && propioId === horario.doctor_id) return true;
  return req.usuario.rol !== 'doctor' && horario.sucursal_empresa_id === req.empresaId;
}

// Evita que un mismo doctor tenga dos bloques que se crucen el mismo dia.
async function hayChoqueDeBloque({ doctorId, diaSemana, horaInicio, horaFin, excluirId }) {
  const valores = [doctorId, diaSemana, horaFin, horaInicio];
  let exclusion = '';
  if (excluirId) {
    valores.push(excluirId);
    exclusion = `and id <> $${valores.length}`;
  }
  const { rows } = await pool.query(
    `select 1 from doctor_horarios
     where doctor_id = $1 and dia_semana = $2 and activo = true
       and hora_inicio < $3 and hora_fin > $4
       ${exclusion}
     limit 1`,
    valores
  );
  return !!rows[0];
}

// Con el cambio ya hecho en la transaccion: si deja citas fuera del horario, lo
// deshace y responde 409 con la lista, para que el usuario decida. Con
// confirmar = true las pasa a 'reagendar' y guarda. null = ya respondio.
async function cerrarCambioDeHorario(req, res, client, bloque, confirmar) {
  const citas = await citasFueraDeHorario(client, {
    doctorId: bloque.doctor_id, empresaId: bloque.sucursal_empresa_id, diaSemana: bloque.dia_semana,
  });
  if (citas.length && !confirmar) {
    await client.query('ROLLBACK');
    res.status(409).json({
      codigo: 'CITAS_FUERA',
      mensaje: `Con ese cambio ${citas.length === 1 ? 'queda 1 cita' : `quedan ${citas.length} citas`} fuera del horario.`,
      citas: citas.map(({ fecha, hora_inicio, paciente_nombre }) => ({ fecha, hora_inicio, paciente_nombre })),
    });
    return null;
  }
  await pasarAReagendar(client, citas, req.usuario?.nombre);
  await client.query('COMMIT');
  return citas.length;
}

// GET /api/doctores/horarios
// Bloques activos de todos los doctores de la clinica, para el calendario. De los
// que atienden en otra solo se dice que tienen horario (sin sucursal ni horas).
async function listarDeLaClinica(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select distinct dh.doctor_id,
              case when s.empresa_id = $1 then dh.sucursal_id end as sucursal_id,
              case when s.empresa_id = $1 then dh.dia_semana end as dia_semana,
              case when s.empresa_id = $1 then dh.hora_inicio end as hora_inicio,
              case when s.empresa_id = $1 then dh.hora_fin end as hora_fin
       from doctor_horarios dh
       join sucursales s on s.id = dh.sucursal_id
       join doctores_empresas de on de.doctor_id = dh.doctor_id and de.empresa_id = $1
       where dh.activo`,
      [req.empresaId]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

// GET /api/doctores/:doctorId/horarios
async function listarPorDoctor(req, res, next) {
  try {
    if (!(await verificarDoctorDeLaEmpresa(req.params.doctorId, req.empresaId))) {
      return res.status(404).json({ mensaje: 'Doctor no encontrado' });
    }
    // Trae tambien los bloques deshabilitados (activo = false) -- se
    // siguen mostrando en el tablero (atenuados, con boton para volver a
    // habilitarlos), solo dejan de contar para el calculo de disponibilidad
    // en Citas (ver disponibilidad() mas abajo, que si sigue filtrando por
    // activo = true) y para el chequeo de choque de horario.
    // sucursal_empresa_id: de que clinica es CADA bloque (un doctor puede
    // atender en varias) -- el frontend lo usa para pintar en verde los
    // bloques de la clinica activa de la sesion y en ambar los de otra, y
    // para decidir si el boton de deshabilitar/eliminar esta habilitado.
    // empresa_nombre: solo para mostrar en la pastilla (un admin viendo un
    // bloque ambar necesita saber de que clinica es, no solo que "no es la
    // mia").
    const { rows } = await pool.query(
      `select dh.*, s.nombre as sucursal_nombre, s.empresa_id as sucursal_empresa_id, e.nombre as empresa_nombre
       from doctor_horarios dh
       join sucursales s on s.id = dh.sucursal_id
       join empresas e on e.id = s.empresa_id
       where dh.doctor_id = $1
       order by dh.dia_semana asc, dh.hora_inicio asc`,
      [req.params.doctorId]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

// POST /api/doctores/:doctorId/horarios
async function crear(req, res, next) {
  try {
    const { dia_semana, hora_inicio, hora_fin, sucursal_id } = req.body;
    if (dia_semana == null || !hora_inicio || !hora_fin) {
      return res.status(400).json({ mensaje: 'dia_semana, hora_inicio y hora_fin son requeridos' });
    }
    if (hora_fin <= hora_inicio) {
      return res.status(400).json({ mensaje: 'La hora de fin debe ser posterior a la hora de inicio.' });
    }
    if (!(await verificarDoctorDeLaEmpresa(req.params.doctorId, req.empresaId))) {
      return res.status(404).json({ mensaje: 'Doctor no encontrado' });
    }

    if (!(await doctorActivoEnEmpresa(req.params.doctorId, req.empresaId))) {
      return res.status(400).json({ mensaje: 'El doctor esta inactivo en esta clinica -- activalo antes de agregar el horario.' });
    }

    // Un doctor (a diferencia de un admin) solo puede agregarse bloques a
    // si mismo -- mismo criterio que puedeGestionarHorario() para
    // actualizar/eliminar.
    if (req.usuario.rol === 'doctor') {
      const propioId = await miDoctorId(req.usuario.id);
      if (propioId !== req.params.doctorId) {
        return res.status(403).json({ mensaje: 'Solo puedes agregar bloques de horario a tu propia agenda.' });
      }
    }

    if (!(await tieneEspecialidadValidaEnEmpresa(req.params.doctorId, req.empresaId))) {
      return res.status(400).json({ mensaje: 'El doctor no tiene ninguna especialidad activa en esta clinica -- activa la especialidad correspondiente antes de agregar el horario.' });
    }

    // El choque se compara por doctor_id + dia_semana a traves de TODAS sus
    // sucursales (sin filtrar por sucursal_id): un doctor no puede estar
    // agendado en dos sedes a la vez, aunque el bloque nuevo sea en una sede
    // distinta a la del bloque existente. Ver DISENO-ZONA-HORARIA-SUCURSALES.md
    // seccion 4.1.b -- no reducir este chequeo por sucursal.
    const choque = await hayChoqueDeBloque({ doctorId: req.params.doctorId, diaSemana: dia_semana, horaInicio: hora_inicio, horaFin: hora_fin });
    if (choque) {
      return res.status(409).json({ mensaje: 'Ese bloque se cruza con otro horario ya registrado para ese dia (en cualquier sucursal).' });
    }

    const sucursalId = await resolverSucursal(sucursal_id, req.empresaId);
    if (!sucursalId) return res.status(400).json({ mensaje: 'La sucursal indicada no existe o no pertenece a esta clinica.' });

    const { rows } = await pool.query(
      `insert into doctor_horarios (doctor_id, sucursal_id, dia_semana, hora_inicio, hora_fin)
       values ($1,$2,$3,$4,$5) returning *`,
      [req.params.doctorId, sucursalId, dia_semana, hora_inicio, hora_fin]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23514') return res.status(400).json({ mensaje: 'Dia u horario fuera de rango.' });
    next(err);
  }
}

// PUT /api/doctores/horarios/:id
async function actualizar(req, res, next) {
  let client;
  try {
    const { dia_semana, hora_inicio, hora_fin, activo, sucursal_id, confirmar } = req.body;

    const actual = await pool.query(
      `select dh.*, s.empresa_id as sucursal_empresa_id
       from doctor_horarios dh join sucursales s on s.id = dh.sucursal_id
       where dh.id = $1`,
      [req.params.id]
    );
    if (!actual.rows[0]) return res.status(404).json({ mensaje: 'Horario no encontrado' });
    const horario = actual.rows[0];
    if (!(await puedeGestionarHorario(req, horario))) {
      return res.status(404).json({ mensaje: 'Horario no encontrado' });
    }

    const nuevoDia = dia_semana ?? horario.dia_semana;
    const nuevoInicio = hora_inicio || horario.hora_inicio;
    const nuevoFin = hora_fin || horario.hora_fin;
    if (nuevoFin <= nuevoInicio) {
      return res.status(400).json({ mensaje: 'La hora de fin debe ser posterior a la hora de inicio.' });
    }

    // Ver nota en crear(): el choque se compara a traves de todas las
    // sucursales del doctor, no solo la de este bloque.
    const choque = await hayChoqueDeBloque({ doctorId: horario.doctor_id, diaSemana: nuevoDia, horaInicio: nuevoInicio, horaFin: nuevoFin, excluirId: horario.id });
    if (choque) {
      return res.status(409).json({ mensaje: 'Ese bloque se cruza con otro horario ya registrado para ese dia (en cualquier sucursal).' });
    }

    let sucursalId = null;
    if (sucursal_id) {
      sucursalId = await resolverSucursal(sucursal_id, req.empresaId);
      if (!sucursalId) return res.status(400).json({ mensaje: 'La sucursal indicada no existe o no pertenece a esta clinica.' });
    }

    client = await pool.connect();
    await client.query('BEGIN');
    const { rows } = await client.query(
      `update doctor_horarios set
         sucursal_id = coalesce($1, sucursal_id),
         dia_semana = coalesce($2, dia_semana),
         hora_inicio = coalesce($3, hora_inicio),
         hora_fin = coalesce($4, hora_fin),
         activo = coalesce($5, activo)
       where id = $6 returning *`,
      [sucursalId, dia_semana, hora_inicio, hora_fin, activo, req.params.id]
    );
    const afectadas = await cerrarCambioDeHorario(req, res, client, horario, confirmar === true);
    if (afectadas !== null) res.json({ ...rows[0], citas_afectadas: afectadas });
  } catch (err) {
    if (client) await client.query('ROLLBACK');
    if (err.code === '23514') return res.status(400).json({ mensaje: 'Dia u horario fuera de rango.' });
    next(err);
  } finally {
    client?.release();
  }
}

// DELETE /api/doctores/horarios/:id
// Igual que al editar: si quedan citas fuera pide confirmar (?confirmar=true).
async function eliminar(req, res, next) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const horario = await client.query(
      `select h.*, s.empresa_id as sucursal_empresa_id
       from doctor_horarios h join sucursales s on s.id = h.sucursal_id
       where h.id = $1
       for update`,
      [req.params.id]
    );
    if (!horario.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ mensaje: 'Horario no encontrado' });
    }
    const h = horario.rows[0];
    if (!(await puedeGestionarHorario(req, h, client))) {
      await client.query('ROLLBACK');
      return res.status(404).json({ mensaje: 'Horario no encontrado' });
    }

    // Las citas que quedan fuera son de la clinica del bloque, que no siempre es la
    // activa: un doctor puede quitar un bloque de otra de sus clinicas.
    await client.query('delete from doctor_horarios where id = $1', [h.id]);
    const afectadas = await cerrarCambioDeHorario(req, res, client, h, req.query.confirmar === 'true');
    if (afectadas !== null) res.json({ eliminado: true, citas_afectadas: afectadas });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
}

// GET /api/doctores/:id/disponibilidad?fecha=YYYY-MM-DD
// Calcula, para ese doctor y esa fecha, los bloques en que atiende segun su
// horario semanal, las citas ya agendadas ese dia, y las franjas libres
// resultantes (en incrementos de DURACION_SLOT_MINUTOS) para elegir con un
// clic en vez de escribir la hora a mano. No bloquea nada: es informativo.
//
// Los bloques/libres se agrupan por sucursal (un doctor puede atender en mas
// de una, en horarios que nunca se cruzan entre si -- hayChoqueDeBloque ya lo
// garantiza sin importar la sucursal). "ocupados" es a nivel de doctor
// completo (no por sucursal): una cita ya agendada ocupa al doctor sin
// importar en que sede fisica este, no puede estar en dos a la vez.
async function disponibilidad(req, res, next) {
  try {
    const { fecha } = req.query;
    if (!fecha) return res.status(400).json({ mensaje: 'El parametro fecha es requerido (YYYY-MM-DD)' });

    if (!(await verificarDoctorDeLaEmpresa(req.params.id, req.empresaId))) {
      return res.status(404).json({ mensaje: 'Doctor no encontrado' });
    }

    const diaSemanaResult = await pool.query('select extract(dow from $1::date)::int as dia_semana', [fecha]);
    const diaSemana = diaSemanaResult.rows[0].dia_semana;

    // Un doctor puede trabajar en varias clinicas (doctores_empresas), cada
    // una con sucursales y horarios propios -- estas dos consultas se
    // limitan a las sucursales de la clinica ACTIVA (req.empresaId); sin
    // ese filtro, un horario configurado en otra clinica se filtraba aca
    // igual, haciendo parecer disponible a un doctor que en esta clinica
    // no tiene ningun horario cargado.
    const tieneHorarioResult = await pool.query(
      `select exists(
         select 1 from doctor_horarios dh
         join sucursales s on s.id = dh.sucursal_id
         where dh.doctor_id = $1 and dh.activo = true and s.empresa_id = $2
       ) as existe`,
      [req.params.id, req.empresaId]
    );

    // Distingue "nunca configuro horario en ningun lado" (doctor nuevo,
    // sigue totalmente libre en esta clinica) de "tiene horario, pero no
    // en esta clinica" (se bloquea aca -- ver tiene_horario_configurado
    // mas abajo y su uso en el frontend, calendario y sinDisponibilidad()).
    const tieneHorarioOtraClinicaResult = await pool.query(
      `select exists(
         select 1 from doctor_horarios dh
         join sucursales s on s.id = dh.sucursal_id
         where dh.doctor_id = $1 and dh.activo = true and s.empresa_id <> $2
       ) as existe`,
      [req.params.id, req.empresaId]
    );

    const bloquesResult = await pool.query(
      `select dh.sucursal_id, s.nombre as sucursal_nombre, s.zona_horaria, dh.hora_inicio, dh.hora_fin
       from doctor_horarios dh
       join sucursales s on s.id = dh.sucursal_id
       where dh.doctor_id = $1 and dh.dia_semana = $2 and dh.activo = true and s.empresa_id = $3
       order by s.nombre asc, dh.hora_inicio asc`,
      [req.params.id, diaSemana, req.empresaId]
    );

    const citasResult = await pool.query(
      `select hora_inicio, hora_fin from citas
       where doctor_id = $1 and fecha = $2 and estado <> 'cancelada'
       order by hora_inicio asc`,
      [req.params.id, fecha]
    );

    const ocupados = citasResult.rows.map((c) => ({ inicio: aMinutos(c.hora_inicio), fin: aMinutos(c.hora_fin) }));

    // Si la fecha consultada es hoy, las franjas cuya hora de inicio ya
    // paso no se ofrecen (no tiene sentido agendar a una hora que ya
    // sucedio). Para una fecha futura esta comparacion nunca descarta nada
    // (la fecha+hora siempre cae despues de "ahora"). Se compara contra la
    // hora actual en la zona horaria DE LA SUCURSAL, no la del servidor
    // (en produccion corre en UTC, distinta de la de la clinica).
    const porSucursal = new Map();
    for (const b of bloquesResult.rows) {
      if (!porSucursal.has(b.sucursal_id)) {
        porSucursal.set(b.sucursal_id, { sucursal_id: b.sucursal_id, sucursal_nombre: b.sucursal_nombre, zona_horaria: b.zona_horaria, bloques: [] });
      }
      porSucursal.get(b.sucursal_id).bloques.push(b);
    }

    const sucursales = [...porSucursal.values()].map(({ sucursal_id, sucursal_nombre, zona_horaria, bloques }) => {
      const libres = [];
      for (const bloque of bloques) {
        const bloqueMinutos = { inicio: aMinutos(bloque.hora_inicio), fin: aMinutos(bloque.hora_fin) };
        const libresBloque = restarOcupados(bloqueMinutos, ocupados);
        for (const { inicio, fin } of libresBloque) {
          for (let t = inicio; t + DURACION_SLOT_MINUTOS <= fin; t += DURACION_SLOT_MINUTOS) {
            const horaInicioTexto = aTexto(t);
            if (esFechaHoraPasada(fecha, horaInicioTexto, zona_horaria)) continue;
            libres.push({ hora_inicio: horaInicioTexto, hora_fin: aTexto(t + DURACION_SLOT_MINUTOS) });
          }
        }
      }
      return {
        sucursal_id,
        sucursal_nombre,
        atiende: bloques.length > 0,
        bloques: bloques.map((b) => ({ hora_inicio: b.hora_inicio.substring(0, 5), hora_fin: b.hora_fin.substring(0, 5) })),
        libres,
      };
    });

    res.json({
      atiende: sucursales.some((s) => s.atiende),
      tiene_horario_configurado: tieneHorarioResult.rows[0].existe,
      tiene_horario_en_otra_clinica: tieneHorarioOtraClinicaResult.rows[0].existe,
      dia_semana: diaSemana,
      ocupados: citasResult.rows.map((c) => ({ hora_inicio: c.hora_inicio.substring(0, 5), hora_fin: c.hora_fin.substring(0, 5) })),
      sucursales,
    });
  } catch (err) { next(err); }
}

module.exports = { listarPorDoctor, listarDeLaClinica, crear, actualizar, eliminar, disponibilidad };
