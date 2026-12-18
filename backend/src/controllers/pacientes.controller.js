const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { rechazoGestion } = require('../utils/permisos');
const { olvidarIntentos } = require('../utils/intentosLogin');
const { enviarCorreo, escaparHtml } = require('../utils/correo');
const { obtenerPolitica, generarPasswordSegunPolitica, validarPassword } = require('../utils/politicaPassword');
const { resolverUsuarioPortal, cambiarEmailAcceso } = require('../utils/resolverUsuarioPortal');
const { notificarRevocacionStaff } = require('../utils/notificacionConsentimiento');
const { enviarSolicitudConsentimiento } = require('../utils/solicitudConsentimiento');
const { estadoConsentimientos } = require('../utils/consentimientosPaciente');
const { tipoSangreInvalido } = require('../utils/fichaMedica');

// tipo_trabajo/lugar_trabajo solo tienen sentido si estado_laboral es
// 'trabaja' -- si no, se limpian para no dejar datos laborales viejos
// colgando (ej. un paciente que se jubilo ya no deberia seguir mostrando
// su antiguo lugar de trabajo).
function normalizarDatosLaborales(estado_laboral, tipo_trabajo, lugar_trabajo) {
  if (estado_laboral !== 'trabaja') return { tipoTrabajo: null, lugarTrabajo: null };
  return { tipoTrabajo: tipo_trabajo || null, lugarTrabajo: lugar_trabajo || null };
}

// Un paciente puede tener varias direcciones (tabla puente
// direcciones_paciente), una marcada como principal -- esa es la que usan
// Google Maps/Waze/WhatsApp al doctor en Citas/historial. Se agregan como
// json_agg, ordenadas con la principal primero.
const SELECT_DIRECCIONES = `
  coalesce((
    select json_agg(json_build_object(
      'id', dp.id, 'direccion', dp.direccion, 'google_maps_url', dp.google_maps_url,
      'pais', dp.pais, 'provincia', dp.provincia, 'distrito', dp.distrito, 'corregimiento', dp.corregimiento,
      'comparte_ubicacion', dp.comparte_ubicacion, 'es_principal', dp.es_principal
    ) order by dp.es_principal desc, dp.created_at)
    from direcciones_paciente dp
    where dp.paciente_id = p.id
  ), '[]') as direcciones
`;

// Lista de familiares del paciente (reemplaza el antiguo campo unico
// "contacto de emergencia"). Se maneja igual que direcciones: el
// frontend la manda completa en el mismo payload de crear/actualizar
// paciente, y se reemplaza como conjunto en cada guardado -- ver
// reemplazarFamiliares.
const SELECT_FAMILIARES = `
  coalesce((
    select json_agg(json_build_object(
      'id', fp.id, 'nombre', fp.nombre, 'telefono', fp.telefono, 'parentesco', fp.parentesco,
      'acepta_whatsapp', fp.acepta_whatsapp
    ) order by fp.created_at)
    from familiares_paciente fp
    where fp.paciente_id = p.id
  ), '[]') as familiares
`;

// Antecedentes patologicos del paciente (del catalogo global
// antecedentes_patologicos, migracion 036). categoria_nombre/
// antecedente_nombre se traen por join solo para mostrar -- la fuente de
// verdad de a que categoria pertenece un antecedente es el catalogo, no
// se duplica aqui. A diferencia de direcciones/familiares, cada fila
// tiene su propio autor (creado_por) y su propio CRUD independiente --
// ver pacienteAntecedentes.controller.js. Aqui solo se usa para MOSTRAR.
const SELECT_ANTECEDENTES = `
  coalesce((
    select json_agg(json_build_object(
      'id', pa.id, 'antecedente_id', pa.antecedente_id,
      'antecedente_nombre', ap.nombre, 'categoria_nombre', c.nombre,
      'fecha_inicio', pa.fecha_inicio, 'tratamiento', pa.tratamiento, 'observacion', pa.observacion,
      'creado_por', pa.creado_por, 'creado_por_nombre', u.nombre,
      'doctor_id', pa.doctor_id, 'doctor_nombre', d.nombre
    ) order by c.nombre, ap.nombre)
    from paciente_antecedente pa
    join antecedentes_patologicos ap on ap.id = pa.antecedente_id
    join categorias_antecedentes c on c.id = ap.categoria_id
    left join usuarios u on u.id = pa.creado_por
    left join doctores d on d.id = pa.doctor_id
    where pa.paciente_id = p.id
  ), '[]') as antecedentes
`;

// El "usuario_id" del paciente es global (una sola cuenta para toda la
// red), pero el acceso de paciente se otorga POR CLINICA
// (usuarios_empresas_rol). Un paciente puede tener usuario_id seteado por
// haber sido invitado en OTRA clinica sin tener todavia acceso en esta --
// el frontend necesita distinguir ambos casos para el boton "Invitar
// acceso" (ver pacientes.component.html).
const TIENE_ACCESO_ESTA_CLINICA = `
  exists(
    select 1 from usuarios_empresas_rol uer
    where uer.usuario_id = p.usuario_id and uer.empresa_id = pe.empresa_id and uer.rol = 'paciente'
  ) as tiene_acceso_esta_clinica
`;

// El paciente puede tener historial en varias clinicas (pacientes_empresas,
// el mismo paciente.id vinculado a varias empresas). Por defecto cada
// clinica solo ve SUS PROPIOS registros ("alias".empresa_id = $2); si
// ademas la clinica DUENA del registro ("alias".empresa_id) activo su
// consentimiento para compartir (pacientes_empresas.comparte_historial_clinico,
// ver migracion 055) Y la clinica que esta consultando ($2) TAMBIEN activo
// el suyo propio, tambien lo ve.
//
// Consentimiento BIDIRECCIONAL (ajustado para Ley 81): no alcanza con que
// la clinica dueña libere el dato -- la que consulta debe haber dado su
// propio consentimiento tambien, no solo estar "vinculada" (activa) al
// paciente. Antes de este ajuste, cualquier clinica con una relacion
// activa con el paciente veia lo compartido por otra sin haber pedido ni
// otorgado su propio consentimiento -- eso es una fuga unidireccional, no
// un cruce autorizado por ambas partes. La revocacion en CUALQUIERA de
// las dos clinicas corta el cruce de inmediato (basta con que uno de los
// dos "exists" deje de cumplirse). $1 = paciente_id, $2 = empresa_id de
// quien consulta (mismo orden que usan estos 4 endpoints).
//
// Ademas, lo COMPARTIDO cruzado (no lo propio) se filtra a citas
// ATENDIDAS: una cita pendiente/cancelada/no_asistio de la otra clinica no
// aporta continuidad de atencion (el fin declarado del consentimiento,
// ver DISENO-CONSENTIMIENTO-DATOS.md) y expone informacion sin valor
// clinico real (ej. una cita futura agendada). La propia clinica sigue
// viendo TODOS los estados de sus propias citas, sin este filtro -- "c"
// es siempre el alias de la tabla citas en las 4 consultas que usan esta
// funcion, independiente del alias que reciba como parametro.
function condicionAccesoHistorial(alias) {
  return `(
    ${alias}.empresa_id = $2
    or (
      c.estado = 'atendida'
      and exists(
        select 1 from pacientes_empresas pe_origen
        where pe_origen.paciente_id = $1
          and pe_origen.empresa_id = ${alias}.empresa_id
          and pe_origen.activo
          and pe_origen.comparte_historial_clinico = true
      )
      and exists(
        select 1 from pacientes_empresas pe_viewer
        where pe_viewer.paciente_id = $1
          and pe_viewer.empresa_id = $2
          and pe_viewer.activo
          and pe_viewer.comparte_historial_clinico = true
      )
    )
  )`;
}

// GET /api/pacientes
// ?mios=1 (pagina Pacientes): a un doctor solo los que tienen alguna cita con el en
// esta clinica. Sin el parametro (el buscador de Nueva cita) siguen todos, para poder
// darle cita a alguien que todavia no es suyo.
async function listar(req, res, next) {
  try {
    const valores = [req.empresaId];
    let soloDoctor = '';
    if (req.query.mios && req.usuario.rol === 'doctor') {
      const { rows: [doc] } = await pool.query('select id from doctores where usuario_id = $1', [req.usuario.id]);
      if (!doc) return res.json([]);
      valores.push(doc.id);
      soloDoctor = 'and exists (select 1 from citas c where c.paciente_id = p.id and c.empresa_id = $1 and c.doctor_id = $2)';
    }
    const { rows } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       where pe.empresa_id = $1 ${soloDoctor}
       order by p.nombre asc`,
      valores
    );
    res.locals.accesoFicha = rows.length ? { total: rows.length } : false;
    res.json(rows);
  } catch (err) { next(err); }
}

async function obtener(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    res.json({ ...rows[0], consentimientos: await estadoConsentimientos(req.params.id) });
  } catch (err) { next(err); }
}

// Valida que a lo sumo una direccion venga marcada como principal --
// mismo limite que ya impone el indice unico parcial en la base de datos,
// pero devolver un 400 claro es mejor que dejar que explote el insert.
function validarDirecciones(direcciones) {
  if (direcciones === undefined) return null;
  if (!Array.isArray(direcciones)) return 'direcciones debe ser un arreglo';
  const principales = direcciones.filter((d) => d.es_principal).length;
  if (principales > 1) return 'Solo una direccion puede marcarse como principal';
  return null;
}

async function reemplazarDirecciones(ejecutor, pacienteId, direcciones) {
  await ejecutor.query('delete from direcciones_paciente where paciente_id = $1', [pacienteId]);
  for (const d of direcciones) {
    await ejecutor.query(
      `insert into direcciones_paciente (paciente_id, direccion, google_maps_url, pais, provincia, distrito, corregimiento, comparte_ubicacion, es_principal)
       values ($1,$2,$3,$4,$5,$6,$7, coalesce($8, false), coalesce($9, false))`,
      [pacienteId, d.direccion || null, d.google_maps_url || null, d.pais || null, d.provincia || null, d.distrito || null, d.corregimiento || null, d.comparte_ubicacion, d.es_principal]
    );
  }
}

// La lista de familiares se manda completa en cada guardado del paciente
// (igual que direcciones) -- se reemplaza como conjunto, no se editan
// filas una a una.
async function reemplazarFamiliares(ejecutor, pacienteId, familiares) {
  await ejecutor.query('delete from familiares_paciente where paciente_id = $1', [pacienteId]);
  for (const f of familiares) {
    if (!f.nombre) continue;
    await ejecutor.query(
      'insert into familiares_paciente (paciente_id, nombre, telefono, parentesco, acepta_whatsapp) values ($1,$2,$3,$4,$5)',
      [pacienteId, f.nombre, f.telefono || null, f.parentesco || null, !!f.acepta_whatsapp]
    );
  }
}

// GET /api/pacientes/buscar?identificacion=X
// Busca un paciente en TODA la red (no solo en esta clinica), para saber
// si ya existe antes de crear uno nuevo -- mismo patron que
// usuarios.buscarPorEmail. No revela si ya esta vinculado a otra clinica,
// solo que la persona ya existe en la plataforma.
async function buscarPorIdentificacion(req, res, next) {
  try {
    const identificacion = (req.query.identificacion || '').trim();
    if (!identificacion) return res.status(400).json({ mensaje: 'identificacion es requerida' });

    // Incluye direcciones/familiares/antecedentes -- el frontend los usa
    // para precargar el formulario de "Nuevo paciente" cuando la persona
    // ya existe en otra clinica de la red (ver onIdentificacionBlur()).
    const { rows } = await pool.query(
      `select p.*, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p where p.identificacion = $1`,
      [identificacion]
    );
    res.locals.accesoFicha = rows[0] ? { pacienteId: rows[0].id } : false;
    if (!rows[0]) return res.json({ existe: false });
    res.json({ existe: true, paciente: rows[0] });
  } catch (err) { next(err); }
}

// POST /api/pacientes
// Si ya existe un paciente con esa identificacion en la red, no se
// duplica: se reutiliza el registro global y solo se crea el vinculo con
// esta clinica (pacientes_empresas). Si no existe, se crea de cero.
async function crear(req, res, next) {
  const client = await pool.connect();
  try {
    const {
      nombre, identificacion, fecha_nacimiento, sexo, telefono, acepta_whatsapp, email,
      estado_civil, estado_laboral, tipo_trabajo, lugar_trabajo,
      direcciones, familiares, alergias, activo, foto, tipo_sangre, medicacion_actual,
    } = req.body;

    if (tipoSangreInvalido(tipo_sangre)) return res.status(400).json({ mensaje: 'El tipo de sangre no es válido' });

    const errorDirecciones = validarDirecciones(direcciones);
    if (errorDirecciones) return res.status(400).json({ mensaje: errorDirecciones });

    const { tipoTrabajo, lugarTrabajo } = normalizarDatosLaborales(estado_laboral, tipo_trabajo, lugar_trabajo);

    await client.query('begin');

    let paciente = null;
    if (identificacion) {
      const r = await client.query('select * from pacientes where identificacion = $1', [identificacion]);
      paciente = r.rows[0] || null;
    }

    if (paciente) {
      const yaVinculado = await client.query(
        'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
        [paciente.id, req.empresaId]
      );
      if (yaVinculado.rows[0]) {
        await client.query('rollback');
        return res.status(409).json({ mensaje: `${paciente.nombre} ya esta registrado en esta clinica.` });
      }
    } else {
      if (!nombre) {
        await client.query('rollback');
        return res.status(400).json({ mensaje: 'nombre es requerido para un paciente nuevo' });
      }
      const ins = await client.query(
        `insert into pacientes (nombre, identificacion, fecha_nacimiento, sexo, telefono, acepta_whatsapp, email, alergias, foto, estado_civil, estado_laboral, tipo_trabajo, lugar_trabajo, tipo_sangre, medicacion_actual)
         values ($1,$2,$3,$4,$5, coalesce($6, false),$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
        [
          nombre, identificacion || null, fecha_nacimiento || null, sexo || null, telefono, acepta_whatsapp, email,
          alergias, foto || null,
          estado_civil || null, estado_laboral || null, tipoTrabajo, lugarTrabajo,
          tipo_sangre || null, medicacion_actual || null,
        ]
      );
      paciente = ins.rows[0];
      if (Array.isArray(direcciones) && direcciones.length) {
        await reemplazarDirecciones(client, paciente.id, direcciones);
      }
      if (Array.isArray(familiares) && familiares.length) {
        await reemplazarFamiliares(client, paciente.id, familiares);
      }
    }

    await client.query(
      `insert into pacientes_empresas (paciente_id, empresa_id, activo) values ($1, $2, coalesce($3, true))`,
      [paciente.id, req.empresaId, activo]
    );

    await client.query('commit');

    const { rows } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [paciente.id, req.empresaId]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('rollback');
    if (err.code === '23505') return res.status(409).json({ mensaje: 'Ya existe un paciente con esa identificacion.' });
    next(err);
  } finally {
    client.release();
  }
}

// PUT /api/pacientes/:id
// Actualiza los datos globales de la persona (nombre, contacto, alergias,
// etc.) y, si viene "activo", el estado de la relacion con ESTA clinica
// puntual (no afecta su estado en otras clinicas).
async function actualizar(req, res, next) {
  const client = await pool.connect();
  try {
    const {
      nombre, identificacion, fecha_nacimiento, sexo, telefono, acepta_whatsapp, email,
      estado_civil, estado_laboral, tipo_trabajo, lugar_trabajo,
      direcciones, familiares, alergias, activo, foto, tipo_sangre, medicacion_actual,
    } = req.body;

    if (tipoSangreInvalido(tipo_sangre)) return res.status(400).json({ mensaje: 'El tipo de sangre no es válido' });

    const errorDirecciones = validarDirecciones(direcciones);
    if (errorDirecciones) return res.status(400).json({ mensaje: errorDirecciones });

    const { tipoTrabajo, lugarTrabajo } = normalizarDatosLaborales(estado_laboral, tipo_trabajo, lugar_trabajo);

    const vinculo = await client.query(
      'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!vinculo.rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    // Una vez el paciente tiene usuario_id (ya es usuario del ecosistema,
    // sin importar en que clinica se invito -- ver TIENE_ACCESO_ESTA_CLINICA
    // arriba), sus datos generales solo los puede tocar el o un super
    // admin. El staff normal puede seguir editando mientras no tenga
    // acceso al portal en ninguna clinica todavia.
    if (!req.usuario.es_super_admin) {
      const { rows: [pacienteActual] } = await client.query('select usuario_id from pacientes where id = $1', [req.params.id]);
      if (pacienteActual?.usuario_id) {
        return res.status(403).json({ mensaje: 'Este paciente ya tiene acceso al portal -- solo el mismo o un super administrador pueden editar sus datos.' });
      }
    }

    await client.query('begin');

    const { rows } = await client.query(
      `update pacientes set
         nombre = coalesce($1, nombre),
         identificacion = coalesce($2, identificacion),
         fecha_nacimiento = coalesce($3, fecha_nacimiento),
         sexo = coalesce($4, sexo),
         telefono = coalesce($5, telefono),
         acepta_whatsapp = coalesce($6, acepta_whatsapp),
         email = coalesce($7, email),
         alergias = coalesce($8, alergias),
         tipo_sangre = case when $16::text is null then tipo_sangre else nullif($16, '') end,
         medicacion_actual = coalesce($17, medicacion_actual),
         foto = coalesce($9, foto),
         estado_civil = coalesce($10, estado_civil),
         estado_laboral = coalesce($11, estado_laboral),
         tipo_trabajo = case when $15 then $12 else tipo_trabajo end,
         lugar_trabajo = case when $15 then $13 else lugar_trabajo end
       where id = $14 returning *`,
      [
        nombre, identificacion, fecha_nacimiento || null, sexo || null, telefono, acepta_whatsapp, email,
        alergias, foto,
        estado_civil || null, estado_laboral || null, tipoTrabajo, lugarTrabajo,
        req.params.id,
        // Actualizacion parcial (ej. solo familiares desde el historial
        // clinico): si no viene estado_laboral, tipo/lugar de trabajo se
        // dejan como estan en vez de quedar en null.
        estado_laboral !== undefined,
        tipo_sangre, medicacion_actual,
      ]
    );

    if (direcciones !== undefined) {
      await reemplazarDirecciones(client, req.params.id, direcciones || []);
    }

    if (familiares !== undefined) {
      await reemplazarFamiliares(client, req.params.id, familiares || []);
    }

    if (activo !== undefined) {
      await client.query(
        'update pacientes_empresas set activo = $1 where paciente_id = $2 and empresa_id = $3',
        [activo, req.params.id, req.empresaId]
      );
    }

    await client.query('commit');

    const { rows: final } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [req.params.id, req.empresaId]
    );
    res.json(final[0] || rows[0]);
  } catch (err) {
    await client.query('rollback');
    if (err.code === '23505') return res.status(409).json({ mensaje: 'Ya existe un paciente con esa identificacion.' });
    next(err);
  } finally {
    client.release();
  }
}

// PUT /api/pacientes/:id/ficha-medica
// Los tres datos medicos que el doctor actualiza durante la consulta. A
// diferencia de actualizar(), vale tambien cuando el paciente ya tiene
// acceso al portal: son datos clinicos, no personales. Cualquier otro campo
// del body se ignora.
async function actualizarFichaMedica(req, res, next) {
  try {
    const { tipo_sangre, alergias, medicacion_actual } = req.body;
    if (tipoSangreInvalido(tipo_sangre)) return res.status(400).json({ mensaje: 'El tipo de sangre no es válido' });
    if ([alergias, medicacion_actual].some((v) => v !== undefined && v !== null && typeof v !== 'string')) {
      return res.status(400).json({ mensaje: 'Las alergias y la medicación deben ser texto' });
    }

    const { rows } = await pool.query(
      `update pacientes p set
         tipo_sangre = case when $3::text is null then p.tipo_sangre else nullif($3, '') end,
         alergias = coalesce($4, p.alergias),
         medicacion_actual = coalesce($5, p.medicacion_actual)
       from pacientes_empresas pe
       where p.id = $1 and pe.paciente_id = p.id and pe.empresa_id = $2
       returning p.id, p.tipo_sangre, p.alergias, p.medicacion_actual`,
      [req.params.id, req.empresaId, tipo_sangre, alergias?.trim(), medicacion_actual?.trim()]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// DELETE /api/pacientes/:id
// Desvincula al paciente de ESTA clinica. No borra su identidad global ni
// su historial en otras clinicas donde este vinculado.
async function eliminar(req, res, next) {
  try {
    const vinculo = await pool.query(
      'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!vinculo.rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    // No se puede desvincular a un paciente que ya tiene citas en esta
    // clinica: quedarian huerfanas (historias/recetas/laboratorio cuelgan
    // de la cita, no del vinculo) -- el historial() de mas abajo exige el
    // vinculo activo para mostrarse, asi que desvincular las dejaria
    // inaccesibles desde la UI aunque sigan existiendo en la base de datos.
    const tieneCitas = await pool.query(
      'select 1 from citas where paciente_id = $1 and empresa_id = $2 limit 1',
      [req.params.id, req.empresaId]
    );
    if (tieneCitas.rows[0]) {
      return res.status(409).json({ mensaje: 'No se puede eliminar: este paciente ya tiene citas registradas en esta clinica.' });
    }

    await pool.query('delete from pacientes_empresas where paciente_id = $1 and empresa_id = $2', [req.params.id, req.empresaId]);
    res.status(204).send();
  } catch (err) { next(err); }
}

// GET /api/pacientes/:id/historial  -> citas del paciente EN ESTA CLINICA, con su
// historia clinica si ya se registro (puede no existir todavia: signos vitales,
// recetas y ordenes de laboratorio se pueden cargar antes de que el doctor
// escriba la consulta, y la cita no debe desaparecer de esta lista por eso).
async function historial(req, res, next) {
  try {
    const vinculo = await pool.query(
      'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!vinculo.rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    const { rows } = await pool.query(
      `select coalesce(hc.id, c.id) as id, c.id as cita_id, c.empresa_id, c.paciente_id, c.doctor_id,
              hc.motivo_consulta, hc.diagnostico, hc.tratamiento, hc.notas, hc.created_at,
              c.fecha as fecha_cita, c.hora_inicio as hora_cita, c.hora_fin as hora_fin_cita,
              c.motivo as motivo_cita, c.estado, c.es_domicilio,
              d.nombre as doctor_nombre, d.telefono as doctor_telefono, d.acepta_whatsapp as doctor_acepta_whatsapp,
              coalesce(
                (select esp.nombre from especialidades esp where esp.id = c.especialidad_id),
                (select string_agg(esp2.nombre, ', ' order by esp2.nombre)
                 from doctor_especialidades de2 join especialidades esp2 on esp2.id = de2.especialidad_id
                 where de2.doctor_id = d.id)
              ) as especialidad_nombre,
              s.nombre as sucursal_nombre,
              emp.nombre as empresa_nombre,
              exists(select 1 from recetas r where r.cita_id = c.id) as tiene_receta,
              exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id) as tiene_laboratorio,
              (case
                when exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id and ol.estado = 'pendiente') then 'pendiente'
                when exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id and ol.estado = 'completada') then 'completada'
                when exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id and ol.estado = 'cancelada') then 'cancelada'
              end) as estado_laboratorio,
              (c.estado = 'pendiente' and (c.fecha + c.hora_fin) < (now() at time zone coalesce(s.zona_horaria, 'America/Panama'))) as vencida
       from citas c
       join doctores d on d.id = c.doctor_id
       left join sucursales s on s.id = c.sucursal_id
       left join historias_clinicas hc on hc.cita_id = c.id
       join empresas emp on emp.id = c.empresa_id
       where c.paciente_id = $1 and ${condicionAccesoHistorial('c')}
       order by c.fecha desc, c.hora_inicio desc`,
      [req.params.id, req.empresaId]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

// GET /api/pacientes/:id/signos-vitales-historial -> todos los signos
// vitales del paciente EN ESTA CLINICA, ordenados cronologicamente. Sirve
// para calcular tendencias (ej. subio/bajo de peso respecto a la consulta
// anterior) sin tener que pedir cita por cita.
async function signosVitalesHistorial(req, res, next) {
  try {
    const vinculo = await pool.query(
      'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!vinculo.rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    const { rows } = await pool.query(
      `select sv.*, c.fecha as fecha_cita, c.hora_inicio as hora_cita
       from signos_vitales sv
       join citas c on c.id = sv.cita_id
       where sv.paciente_id = $1 and ${condicionAccesoHistorial('sv')}
       order by c.fecha asc, c.hora_inicio asc`,
      [req.params.id, req.empresaId]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

// GET /api/pacientes/:id/laboratorio-historial -> todas las ordenes de
// laboratorio del paciente EN ESTA CLINICA (de cualquier cita), para
// mostrarlas en un solo lugar sin tener que abrir cita por cita.
async function laboratorioHistorial(req, res, next) {
  try {
    const vinculo = await pool.query(
      'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!vinculo.rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    const { rows } = await pool.query(
      `select ol.*, c.fecha as fecha_cita, c.hora_inicio as hora_cita, d.nombre as doctor_nombre
       from ordenes_laboratorio ol
       join citas c on c.id = ol.cita_id
       join doctores d on d.id = ol.doctor_id
       where ol.paciente_id = $1 and ${condicionAccesoHistorial('ol')}
       order by c.fecha desc, c.hora_inicio desc`,
      [req.params.id, req.empresaId]
    );

    const ordenes = await Promise.all(rows.map(async (o) => {
      const examenes = await pool.query(
        'select * from orden_laboratorio_examenes where orden_id = $1 order by orden asc, created_at asc',
        [o.id]
      );
      return { ...o, examenes: examenes.rows };
    }));
    res.json(ordenes);
  } catch (err) { next(err); }
}

// GET /api/pacientes/:id/recetas-historial -> todas las recetas del
// paciente EN ESTA CLINICA (de cualquier cita), para mostrarlas en un
// solo lugar sin tener que abrir cita por cita.
async function recetasHistorial(req, res, next) {
  try {
    const vinculo = await pool.query(
      'select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!vinculo.rows[0]) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    const { rows } = await pool.query(
      `select r.*, c.fecha as fecha_cita, c.hora_inicio as hora_cita, d.nombre as doctor_nombre
       from recetas r
       join citas c on c.id = r.cita_id
       join doctores d on d.id = r.doctor_id
       where r.paciente_id = $1 and ${condicionAccesoHistorial('r')}
       order by c.fecha desc, c.hora_inicio desc`,
      [req.params.id, req.empresaId]
    );

    const recetas = await Promise.all(rows.map(async (r) => {
      const medicamentos = await pool.query(
        'select * from receta_medicamentos where receta_id = $1 order by orden asc, created_at asc',
        [r.id]
      );
      return { ...r, medicamentos: medicamentos.rows };
    }));
    res.json(recetas);
  } catch (err) { next(err); }
}

// POST /api/pacientes/:id/invitar
// Crea (o reutiliza, con confirmacion -- ver resolverUsuarioPortal()) una
// cuenta de acceso de solo lectura para el paciente (rol 'paciente' en
// usuarios_empresas_rol, solo ve su propio perfil y sus citas -- ver
// portalPaciente.controller.js). Si el correo del paciente ya es una
// cuenta existente (ej. tambien es doctor/admin en otra clinica, o el
// mismo paciente ya fue invitado antes desde otra clinica), se reutiliza
// esa misma cuenta en vez de crear una segunda -- pero nunca se le pisa el
// rol que ya tenga en una clinica donde ya trabaja.
async function invitar(req, res, next) {
  const client = await pool.connect();
  try {
    const pacienteRes = await client.query(
      `select p.* from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const paciente = pacienteRes.rows[0];
    if (!paciente) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    if (!paciente.email) return res.status(400).json({ mensaje: 'El paciente no tiene correo registrado' });

    await client.query('begin');

    let usuarioId = paciente.usuario_id;
    let nuevaCuenta = false;
    let passwordTemporal = null;

    if (!usuarioId) {
      try {
        const resuelto = await resolverUsuarioPortal({
          client, nombre: paciente.nombre, email: paciente.email,
          confirmarVincularExistente: req.body.confirmarVincularExistente === true,
          tablaVinculo: 'pacientes', etiquetaVinculo: 'paciente',
        });
        usuarioId = resuelto.usuarioId;
        nuevaCuenta = resuelto.nuevaCuenta;
        passwordTemporal = resuelto.passwordTemporal;
      } catch (err) {
        await client.query('rollback');
        if (err.yaVinculadoAOtro) {
          return res.status(409).json({
            mensaje: `Ya existe una cuenta con el correo ${paciente.email}, pero ya esta vinculada a otro paciente ("${err.otroNombre}") -- una cuenta no puede representar a dos pacientes distintos. Corrige el correo de este paciente antes de invitarlo.`,
          });
        }
        if (err.requiereConfirmacion) {
          return res.status(409).json({
            mensaje: `Ya existe una cuenta con el correo ${paciente.email}, a nombre de "${err.cuentaExistente.nombre}". Si es la misma persona, confirma para vincularla -- si no, corrige el correo del paciente antes de invitarlo.`,
            requiereConfirmacion: true,
            cuenta_existente_nombre: err.cuentaExistente.nombre,
          });
        }
        throw err;
      }
      await client.query('update pacientes set usuario_id = $1 where id = $2', [usuarioId, paciente.id]);
    }

    // Una cuenta puede tener a la vez un rol de staff (admin/doctor/
    // recepcionista) Y el rol 'paciente' en la MISMA clinica -- ej. un
    // admin que ademas es paciente de su propia clinica ve "Clinica
    // (admin)" y "Clinica (paciente)" como opciones separadas al hacer
    // login (ver auth.controller.js#continuarLoginTrasPassword). Por eso
    // aqui solo bloqueamos si YA es paciente ahi, sin importar si tiene
    // ademas un rol de staff.
    const yaEsPaciente = await client.query(
      "select 1 from usuarios_empresas_rol where usuario_id = $1 and empresa_id = $2 and rol = 'paciente'",
      [usuarioId, req.empresaId]
    );
    if (yaEsPaciente.rows[0]) {
      await client.query('rollback');
      return res.status(409).json({ mensaje: 'Este paciente ya tiene acceso a esta clinica.' });
    }
    await client.query(
      `insert into usuarios_empresas_rol (usuario_id, empresa_id, rol) values ($1, $2, 'paciente')`,
      [usuarioId, req.empresaId]
    );

    const empresaRes = await client.query('select nombre from empresas where id = $1', [req.empresaId]);
    const empresaNombre = empresaRes.rows[0]?.nombre || 'la clinica';

    await client.query('commit');

    const enlace = `${process.env.CORS_ORIGIN || 'http://localhost:4201'}/login`;
    const correo = nuevaCuenta
      ? {
          destinatario: paciente.email,
          asunto: `Acceso a tu portal de paciente - ${empresaNombre}`,
          texto: `Hola ${paciente.nombre},\n\n${empresaNombre} te dio acceso a tu portal de paciente, donde puedes consultar tus datos y tus citas.\n\nUsuario: ${paciente.email}\nContrasena temporal: ${passwordTemporal}\n\nIngresa aqui: ${enlace}\n\nPor seguridad, se te pedira cambiar esta contrasena la primera vez que inicies sesion.`,
          html: `<p>Hola ${escaparHtml(paciente.nombre)},</p><p>${escaparHtml(empresaNombre)} te dio acceso a tu portal de paciente, donde puedes consultar tus datos y tus citas.</p><p>Usuario: ${escaparHtml(paciente.email)}<br>Contrasena temporal: <code style="font-size:16px;font-weight:bold;">${escaparHtml(passwordTemporal)}</code></p><p>Ingresa aqui: <a href="${enlace}">${enlace}</a></p><p>Por seguridad, se te pedira cambiar esta contrasena la primera vez que inicies sesion.</p>`,
        }
      : {
          destinatario: paciente.email,
          asunto: `Acceso a tu portal de paciente - ${empresaNombre}`,
          texto: `Hola ${paciente.nombre},\n\n${empresaNombre} te dio acceso a tu portal de paciente, donde puedes consultar tus datos y tus citas.\n\nYa tenias una cuenta en el sistema (${paciente.email}): inicia sesion con tu contrasena habitual.\n\nIngresa aqui: ${enlace}`,
          html: `<p>Hola ${escaparHtml(paciente.nombre)},</p><p>${escaparHtml(empresaNombre)} te dio acceso a tu portal de paciente, donde puedes consultar tus datos y tus citas.</p><p>Ya tenias una cuenta en el sistema (${escaparHtml(paciente.email)}): inicia sesion con tu contrasena habitual.</p><p>Ingresa aqui: <a href="${enlace}">${enlace}</a></p>`,
        };
    enviarCorreo(correo).catch((err) => console.error('Error enviando correo de invitacion a paciente:', err.message));

    const { rows: final } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [paciente.id, req.empresaId]
    );
    res.json(final[0]);
  } catch (err) {
    await client.query('rollback');
    next(err);
  } finally {
    client.release();
  }
}

// DELETE /api/pacientes/:id/invitar -- revoca el acceso de paciente en
// ESTA clinica puntual (borra solo la fila usuarios_empresas_rol de esta
// clinica). No borra la cuenta ni toca su acceso de paciente en otras
// clinicas -- si tenia varias, sigue entrando como paciente para las
// demas. pacientes.usuario_id no se limpia: el vinculo con la cuenta es
// global y sigue siendo util si se le vuelve a invitar aqui despues.
// Al quitar el acceso, si esta era la UNICA clinica donde el paciente
// tenia rol 'paciente' con esa cuenta, tambien se limpia pacientes.usuario_id
// -- si no, una proxima invitacion reutilizaria para siempre la misma
// cuenta (ver resolverUsuarioPortal()), incluso si esa cuenta quedo mal
// vinculada por un correo mal escrito. usuario_id es GLOBAL (una sola
// cuenta para toda la red), por eso el chequeo es "en NINGUNA clinica",
// no solo esta -- limpiarlo mientras el paciente sigue teniendo acceso
// activo en otra clinica dejaria ese acceso "huerfano" (tiene_acceso_esta_clinica
// se calcula por join contra p.usuario_id, asi que pasaria a verse como
// que nunca tuvo acceso ahi, sin borrar la fila real).
async function desinvitar(req, res, next) {
  try {
    const pacienteRes = await pool.query(
      `select p.usuario_id from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const paciente = pacienteRes.rows[0];
    if (!paciente) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    if (!paciente.usuario_id) return res.status(404).json({ mensaje: 'Este paciente no tiene acceso en esta clinica' });

    const { rowCount } = await pool.query(
      "delete from usuarios_empresas_rol where usuario_id = $1 and empresa_id = $2 and rol = 'paciente'",
      [paciente.usuario_id, req.empresaId]
    );
    if (!rowCount) return res.status(404).json({ mensaje: 'Este paciente no tiene acceso en esta clinica' });

    const quedaAcceso = await pool.query(
      "select 1 from usuarios_empresas_rol where usuario_id = $1 and rol = 'paciente'",
      [paciente.usuario_id]
    );
    if (!quedaAcceso.rows[0]) {
      await pool.query('update pacientes set usuario_id = null where id = $1', [req.params.id]);
    }

    const { rows: final } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [req.params.id, req.empresaId]
    );
    res.json(final[0]);
  } catch (err) { next(err); }
}

// PUT /api/pacientes/:id/correo-acceso (solo admin) -- corrige el correo de
// LOGIN (usuarios.email) de un paciente ya invitado, sin tocar su correo de
// contacto (pacientes.email). Pensado para dos casos: el paciente perdio
// acceso a la bandeja de su correo de login, o quedo mal escrito al
// invitarlo (ver resolverUsuarioPortal()) -- antes de esto, la unica forma
// de corregirlo era un UPDATE directo en la base de datos.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function cambiarCorreoAcceso(req, res, next) {
  try {
    const nuevoEmail = String(req.body.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(nuevoEmail)) return res.status(400).json({ mensaje: 'Correo invalido' });

    const pacienteRes = await pool.query(
      `select p.email, p.usuario_id, u.email as usuario_email from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       join usuarios u on u.id = p.usuario_id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const paciente = pacienteRes.rows[0];
    if (!paciente) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    if (!paciente.usuario_id) return res.status(400).json({ mensaje: 'Este paciente no tiene una cuenta de acceso vinculada' });
    const rechazo = await rechazoGestion(req.usuario, paciente.usuario_id);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });

    try {
      await cambiarEmailAcceso({ pool, usuarioId: paciente.usuario_id, nuevoEmail });
    } catch (err) {
      if (err.correoOcupado) return res.status(409).json({ mensaje: 'Ese correo ya pertenece a otra cuenta.' });
      throw err;
    }

    // Si el correo de contacto (pacientes.email) coincidia con el de
    // acceso ANTES del cambio, se mantienen sincronizados: se actualiza
    // tambien el de contacto al nuevo valor. Si ya venian distintos (ej.
    // el caso de una cuenta vinculada con un correo mal escrito, ver
    // resolverUsuarioPortal()), no se toca -- ya eran intencionalmente
    // (o accidentalmente) dos valores distintos y no hay forma de saber
    // cual de los dos es el correcto.
    if (paciente.email && paciente.email.toLowerCase() === paciente.usuario_email.toLowerCase()) {
      await pool.query('update pacientes set email = $1 where id = $2', [nuevoEmail, req.params.id]);
    }

    const { rows: final } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [req.params.id, req.empresaId]
    );
    res.json(final[0]);
  } catch (err) { next(err); }
}

// POST /api/pacientes/:id/consentimiento-datos -- le pide al paciente,
// por correo, autorizacion para que ESTA clinica comparta su historial
// clinico (citas/historias/signos vitales/recetas/laboratorio, NO
// antecedentes patologicos, que ya se comparten siempre) con las demas
// clinicas del ecosistema a las que tambien este vinculado. Es por
// clinica: la aprobacion queda en pacientes_empresas de ESTA relacion,
// no afecta lo que otras clinicas hayan decidido (ver
// condicionAccesoHistorial mas arriba). El link del correo no ejecuta
// nada solo, lleva a una pagina publica que pide un click final (y, si
// es "aceptar", el codigo OTP) antes de registrar la respuesta -- ver
// consentimientoDatos.controller.js.
async function solicitarConsentimientoDatos(req, res, next) {
  try {
    const pacienteRes = await pool.query(
      `select p.nombre, p.identificacion, p.email
       from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const paciente = pacienteRes.rows[0];
    if (!paciente) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    if (!paciente.email) return res.status(400).json({ mensaje: 'Este paciente no tiene correo registrado' });

    const empresaRes = await pool.query('select nombre, email, telefono from empresas where id = $1', [req.empresaId]);
    const empresa = empresaRes.rows[0];

    try {
      await enviarSolicitudConsentimiento({ pacienteId: req.params.id, empresaId: req.empresaId, paciente, empresa });
    } catch (err) {
      return res.status(502).json({ mensaje: 'No se pudo enviar el correo de consentimiento. Intenta de nuevo.' });
    }

    const { rows: final } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [req.params.id, req.empresaId]
    );
    res.json(final[0]);
  } catch (err) { next(err); }
}

// DELETE /api/pacientes/:id/consentimiento-datos -- el staff tambien
// puede DESACTIVAR el compartir directamente (sin correo/OTP, mismo
// criterio que el paciente revocandolo el mismo desde su portal, ver
// portalPaciente.controller.js#revocarConsentimiento) -- pedirlo si
// requiere el consentimiento explicito del paciente por correo, pero
// quitarlo es una accion protectora/reversible que no necesita ese
// mismo nivel de friccion. Dispara la misma notificacion de rechazo
// (a super-admin + esta clinica, con copia al paciente).
async function rechazarConsentimientoDatos(req, res, next) {
  try {
    const pacienteRes = await pool.query(
      `select p.nombre, p.identificacion, p.email as paciente_email, e.nombre as empresa_nombre, e.email as empresa_email, e.telefono as empresa_telefono
       from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       join empresas e on e.id = pe.empresa_id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const paciente = pacienteRes.rows[0];
    if (!paciente) return res.status(404).json({ mensaje: 'Paciente no encontrado' });

    await pool.query(
      `update pacientes_empresas set comparte_historial_clinico = false where paciente_id = $1 and empresa_id = $2`,
      [req.params.id, req.empresaId]
    );

    await notificarRevocacionStaff({
      registro: {
        paciente_id: req.params.id,
        empresa_id: req.empresaId,
        paciente_nombre: paciente.nombre,
        identificacion: paciente.identificacion,
        paciente_email: paciente.paciente_email,
        empresa_nombre: paciente.empresa_nombre,
        empresa_email: paciente.empresa_email,
        empresa_telefono: paciente.empresa_telefono,
      },
    });

    const { rows: final } = await pool.query(
      `select p.*, pe.activo, pe.comparte_historial_clinico, ${TIENE_ACCESO_ESTA_CLINICA}, ${SELECT_DIRECCIONES}, ${SELECT_FAMILIARES}, ${SELECT_ANTECEDENTES}
       from pacientes p join pacientes_empresas pe on pe.paciente_id = p.id and pe.empresa_id = $2
       where p.id = $1`,
      [req.params.id, req.empresaId]
    );
    res.json(final[0]);
  } catch (err) { next(err); }
}

// POST /api/pacientes/:id/resetear-password -- solo si el paciente ya
// tiene acceso de portal EN ESTA CLINICA (mismo criterio que
// desinvitar). Genera un password nuevo (segun la politica activa, no
// solo el minimo -- ver generarPasswordSegunPolitica) y lo envia por
// correo; nunca se devuelve en la respuesta. El correo se envia ANTES de
// guardar el cambio: si el envio falla, la contrasena actual no se
// toca.
async function resetearPassword(req, res, next) {
  try {
    const pacienteRes = await pool.query(
      `select p.nombre, p.email, p.usuario_id, ${TIENE_ACCESO_ESTA_CLINICA}
       from pacientes p
       join pacientes_empresas pe on pe.paciente_id = p.id
       where p.id = $1 and pe.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const paciente = pacienteRes.rows[0];
    if (!paciente) return res.status(404).json({ mensaje: 'Paciente no encontrado' });
    if (!paciente.tiene_acceso_esta_clinica) {
      return res.status(404).json({ mensaje: 'Este paciente no tiene acceso al portal en esta clinica' });
    }
    const rechazo = await rechazoGestion(req.usuario, paciente.usuario_id);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });

    const politica = await obtenerPolitica();
    // Si el admin escribe una contrasena a mano (ej. el correo del paciente
    // tiene un error y no le va a llegar el generado), se valida contra la
    // politica igual que cualquier password nuevo -- la autogenerada no se
    // valida porque su cambio ya se fuerza en el primer login.
    const { password: passwordManual } = req.body;
    let passwordTemporal = passwordManual;
    if (passwordManual) {
      const errores = validarPassword(passwordManual, politica);
      if (errores.length) return res.status(400).json({ mensaje: errores.join(', ') });
    } else {
      passwordTemporal = generarPasswordSegunPolitica(politica);
    }
    const password_hash = await bcrypt.hash(passwordTemporal, 10);

    const empresaRes = await pool.query('select nombre from empresas where id = $1', [req.empresaId]);
    const empresaNombre = empresaRes.rows[0]?.nombre || 'la clinica';
    const enlace = `${process.env.CORS_ORIGIN || 'http://localhost:4201'}/login`;

    try {
      await enviarCorreo({
        destinatario: paciente.email,
        asunto: `Tu contrasena fue restablecida - ${empresaNombre}`,
        texto: `Hola ${paciente.nombre},\n\n${empresaNombre} restablecio la contrasena de tu portal de paciente.\n\nUsuario: ${paciente.email}\nContrasena temporal: ${passwordTemporal}\n\nIngresa aqui: ${enlace}\n\nPor seguridad, se te pedira cambiar esta contrasena la primera vez que inicies sesion.`,
        html: `<p>Hola ${escaparHtml(paciente.nombre)},</p><p>${escaparHtml(empresaNombre)} restablecio la contrasena de tu portal de paciente.</p><p>Usuario: ${escaparHtml(paciente.email)}<br>Contrasena temporal: <code style="font-size:16px;font-weight:bold;">${escaparHtml(passwordTemporal)}</code></p><p>Ingresa aqui: <a href="${enlace}">${enlace}</a></p><p>Por seguridad, se te pedira cambiar esta contrasena la primera vez que inicies sesion.</p>`,
      });
    } catch (err) {
      return res.status(502).json({ mensaje: 'No se pudo enviar el correo con la nueva contrasena. Intenta de nuevo.' });
    }

    await pool.query(
      'update usuarios set password_hash = $1, debe_cambiar_password = true where id = $2',
      [password_hash, paciente.usuario_id]
    );
    await olvidarIntentos(paciente.usuario_id);

    res.json({ mensaje: `Se envio una nueva contrasena al correo ${paciente.email}` });
  } catch (err) { next(err); }
}

module.exports = { listar, obtener, crear, actualizar, actualizarFichaMedica, eliminar, historial, buscarPorIdentificacion, signosVitalesHistorial, laboratorioHistorial, recetasHistorial, invitar, desinvitar, cambiarCorreoAcceso, resetearPassword, solicitarConsentimientoDatos, rechazarConsentimientoDatos };
