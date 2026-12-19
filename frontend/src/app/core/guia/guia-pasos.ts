import { Usuario } from '../models/models';
import { PERMISO_DE_RUTA } from '../services/auth.service';

// Contenido de la Guia de usuario (pantalla /guia y su PDF). Cada paso dice a
// que roles les sirve; las imagenes estan en assets/guia (datos ficticios).
// Al cambiar una pantalla, revisar aqui su paso y su imagen.

export type RolGuia = 'super' | 'admin' | 'recepcionista' | 'doctor' | 'paciente' | 'otro';

// Claves que devuelve GET /api/guia/progreso.
export type ClaveProgreso =
  | 'foto' | 'dos_pasos' | 'sucursal' | 'especialidad' | 'doctor' | 'horario' | 'usuario' | 'paciente' | 'portal'
  | 'cita' | 'signos' | 'consulta' | 'receta' | 'laboratorio' | 'campana' | 'mi_perfil' | 'mi_familiar';

export interface ImagenGuia { src: string; pie: string }

export interface PasoGuia {
  id: string;
  roles: RolGuia[];
  titulo: string;
  resumen: string;
  pasos: string[];
  consejos?: string[];
  imagenes: ImagenGuia[];
  // Pantalla del boton "Ir a esta pantalla" y como se llama en el menu.
  ruta?: string;
  menu?: string;
  hecho?: ClaveProgreso;
  // Si no basta con poder entrar a `ruta`.
  permiso?: string;
  // No cuenta para el avance.
  opcional?: boolean;
}

export interface SeccionGuia { titulo: string; descripcion: string; pasos: PasoGuia[] }

const img = (nombre: string, pie: string): ImagenGuia => ({ src: `assets/guia/${nombre}.jpg`, pie });

const TODOS: RolGuia[] = ['super', 'admin', 'recepcionista', 'doctor', 'paciente'];
const GESTION: RolGuia[] = ['super', 'admin'];
const RECEPCION: RolGuia[] = ['super', 'admin', 'recepcionista'];
const CLINICO: RolGuia[] = ['super', 'admin', 'doctor'];

const GUIA: SeccionGuia[] = [
  {
    titulo: 'Primeros pasos',
    descripcion: 'Entra al sistema y deja tu cuenta en orden.',
    pasos: [
      {
        id: 'ingreso', roles: TODOS, titulo: 'Entra al sistema',
        resumen: 'Tu clínica crea la cuenta y te llega por correo una contraseña temporal.',
        pasos: [
          'Escribe tu correo y tu contraseña, y pulsa «Ingresar».',
          'Si tienes acceso a más de una clínica, elige con cuál vas a trabajar.',
          'La primera vez, cambia la contraseña temporal por una tuya.',
          'Lee los términos y condiciones y la política de privacidad, marca las casillas y pulsa «Aceptar y continuar».',
        ],
        consejos: [
          'Si olvidaste la contraseña, usa «¿Olvidaste tu contraseña?» en la misma pantalla.',
          'Si fallas varias veces seguidas, tu acceso se bloquea por un tiempo. Para entrar antes, restablece la contraseña o pide a un administrador que te desbloquee.',
          'La sesión se cierra sola tras un rato sin actividad. Antes sale un aviso para seguir conectado.',
        ],
        imagenes: [img('login', 'Pantalla de ingreso.'), img('aceptar', 'Aceptación de los términos y la política de privacidad.')],
      },
      {
        id: 'inicio', roles: RECEPCION, titulo: 'Conoce la pantalla de inicio',
        resumen: '«Resumen» muestra cómo va el día en la clínica.',
        pasos: [
          'Mira las tarjetas: pacientes y doctores activos, citas de hoy y citas pendientes.',
          'Si hay «Citas por reagendar», pulsa la tarjeta para ver cuáles son.',
          '«Solicitudes de cita» cuenta las que llegaron desde la página pública y esperan respuesta; se pone en amarillo si hay alguna. Púlsala para ir a la lista.',
          'Si la clínica tiene varias sucursales, usa el filtro «Sucursal».',
          'El menú de la izquierda lleva a cada pantalla. «Contraer menu» lo deja solo con iconos.',
        ],
        imagenes: [img('resumen', 'Resumen general de la clínica.')],
        ruta: '/dashboard', menu: 'Resumen',
      },
      {
        id: 'cuenta', roles: TODOS, titulo: 'Ajusta tu cuenta', opcional: true, hecho: 'foto',
        resumen: 'Foto, contraseña, correo de acceso, avisos y tema claro u oscuro.',
        pasos: [
          'Pulsa tu nombre, arriba a la derecha, para abrir el menú de tu cuenta.',
          'Elige «Cambiar foto de perfil», «Cambiar contrasena» o «Cambiar correo de acceso».',
          'La campana muestra tus avisos. El botón de la luna o el sol cambia el tema.',
          'Para cerrar la sesión, pulsa «Salir».',
        ],
        consejos: ['El correo nuevo no se aplica hasta que lo confirmas con el enlace que te llega.'],
        imagenes: [img('cuenta', 'Menú de tu cuenta.')],
      },
      {
        id: 'dos-pasos', roles: TODOS, titulo: 'Activa la verificación en dos pasos', opcional: true, hecho: 'dos_pasos',
        resumen: 'Además de la contraseña, el sistema te pide un código de tu teléfono. Es la mejor protección para tu cuenta.',
        pasos: [
          'Instala una app autenticadora, como Google Authenticator.',
          'Pulsa tu nombre, elige «Seguridad (2FA)» y luego «Activar 2FA».',
          'Escanea el código con la app.',
          'Escribe una frase-reto que solo tú sepas y el código de 6 dígitos, y pulsa «Confirmar y activar».',
        ],
        consejos: ['Guarda bien la frase-reto: la necesitas si pierdes el teléfono y no se puede recuperar.'],
        imagenes: [img('seguridad', 'Activar la verificación en dos pasos.')],
      },
    ],
  },
  {
    titulo: 'Prepara la clínica',
    descripcion: 'Lo que debe estar listo antes de dar la primera cita. Sigue este orden.',
    pasos: [
      {
        id: 'clinicas', roles: ['super'], titulo: 'Registra la clínica',
        resumen: 'Cada clínica tiene sus propios doctores, pacientes y citas.',
        pasos: [
          'Entra a «Clinicas» y pulsa «+ Nueva clinica».',
          'Escribe el nombre, la identificación y los datos de contacto, y agrega el logo.',
          'Pulsa «Guardar».',
          'Vuelve a abrirla con el lápiz para asociar usuarios que ya existen.',
        ],
        consejos: ['El logo sale en la parte superior del sistema y en los documentos.'],
        imagenes: [img('clinicas', 'Clínicas que usan el sistema.')],
        ruta: '/empresas', menu: 'Clinicas',
      },
      {
        id: 'sucursales', permiso: 'sucursales.crear', roles: GESTION, titulo: 'Crea las sucursales', hecho: 'sucursal',
        resumen: 'Toda cita y todo horario pertenecen a una sucursal. Crea al menos una.',
        pasos: [
          'Entra a «Sucursales» y pulsa «+ Nueva sucursal».',
          'Escribe el nombre, la dirección y el teléfono.',
          'Pulsa «Elegir en el mapa» y marca el punto exacto.',
          'Revisa la zona horaria y, si quieres, las horas de apertura y cierre.',
          'Pulsa «Guardar».',
        ],
        consejos: ['Con la ubicación guardada puedes enviársela al paciente por WhatsApp.'],
        imagenes: [img('sucursales', 'Sucursales de la clínica.')],
        ruta: '/sucursales', menu: 'Sucursales',
      },
      {
        id: 'especialidades', permiso: 'especialidades.crear', roles: GESTION, titulo: 'Activa las especialidades', hecho: 'especialidad',
        resumen: 'Elige del catálogo general las que ofrece tu clínica.',
        pasos: [
          'Entra a «Especialidades» y pulsa «+ Activar especialidad».',
          'Elige la especialidad y pulsa «Activar».',
          'Repite con cada una que ofrezcas.',
        ],
        imagenes: [img('especialidades', 'Especialidades activas en la clínica.')],
        ruta: '/especialidades', menu: 'Especialidades',
      },
      {
        id: 'doctores', permiso: 'doctores.crear', roles: GESTION, titulo: 'Registra a los doctores', hecho: 'doctor',
        resumen: 'Ficha de cada especialista y, si lo necesita, su acceso al sistema.',
        pasos: [
          'Entra a «Doctores» y pulsa «+ Nuevo doctor».',
          'Escribe primero la cédula: si el doctor ya está en otra clínica de la red, se usan sus datos.',
          'Completa el nombre, la especialidad, el número de colegiado y el contacto, y guarda.',
          'Para que entre al sistema, pulsa en su fila el botón de la persona con el signo + y elige si le avisas por correo o por WhatsApp.',
        ],
        consejos: [
          'Un doctor puede tener varias especialidades: usa «+ Agregar especialidad».',
          'En «Tarifas de consulta» pon cuánto cobra en su turno, por videollamada y a domicilio. Al agendar, la tarifa se llena sola y va en el correo de confirmación.',
        ],
        imagenes: [img('doctores', 'Catálogo de doctores.')],
        ruta: '/doctores', menu: 'Doctores',
      },
      {
        id: 'horario', permiso: 'horarios.crear', roles: GESTION, titulo: 'Define el horario de cada doctor', hecho: 'horario',
        resumen: 'Sin horario, el doctor sale en gris y no se le pueden dar citas.',
        pasos: [
          'En «Doctores», pulsa el botón del calendario en la fila del doctor.',
          'Elige la sucursal.',
          'Arrastra sobre un día para marcar las horas, o escribe el día y las horas en el formulario.',
          'Pulsa «+ Agregar bloque» para guardarlo.',
          'Para corregir un bloque, púlsalo, cámbialo y pulsa «Guardar cambios».',
        ],
        consejos: ['Si un doctor falta por un tiempo, deshabilita el bloque en vez de borrarlo.'],
        imagenes: [img('horario', 'Horario semanal de un doctor.')],
        ruta: '/doctores', menu: 'Doctores',
      },
      {
        id: 'usuarios', permiso: 'usuarios.crear', roles: GESTION, titulo: 'Da acceso a tu equipo', hecho: 'usuario',
        resumen: 'Cada persona entra con su propia cuenta y ve solo lo que le corresponde.',
        pasos: [
          'Entra a «Usuarios» y pulsa «+ Nuevo usuario».',
          'Escribe el correo. Si la persona ya tiene cuenta, no hace falta nombre ni contraseña.',
          'Elige el rol: «Recepcionista», «Doctor», «Administrador» u otro que tu clínica use.',
          'Pulsa «Guardar».',
        ],
        consejos: [
          'Recepcionista: agenda, pacientes y signos vitales. Doctor: sus citas y consultas. Administrador: toda la clínica.',
          'A un doctor dale el acceso desde «Doctores», con el botón de la persona con el signo +. Si creas aquí su cuenta, sale «Falta enlazar su ficha» y no ve sus citas hasta que pulses ese botón.',
          'Cuando alguien deje de trabajar en la clínica, quítale el acceso ese mismo día.',
          'Si alguien falló varias veces la contraseña, aparece «Intentos fallidos»: pulsa «Desbloquear» para que entre sin esperar.',
          'Con «Bloquear» le cierras la entrada a una persona por un tiempo o hasta nuevo aviso. Su sesión se cierra en el momento.',
          'Para exigirle la verificación en dos pasos, edítala y marca «Exigir la verificación en dos pasos».',
        ],
        imagenes: [img('usuarios', 'Usuarios de la clínica.')],
        ruta: '/usuarios', menu: 'Usuarios',
      },
      {
        id: 'accesos', permiso: 'accesos.ver', roles: GESTION, titulo: 'Revisa quién consulta las fichas', opcional: true,
        resumen: 'Queda anotado quién vio los datos de cada paciente y cuándo.',
        pasos: [
          'Entra a «Consultas a fichas».',
          'Elige las fechas o escribe el nombre de un paciente o de alguien de tu equipo, y pulsa «Buscar».',
          'Pulsa «Exportar CSV» si necesitas entregar el registro.',
        ],
        consejos: ['Si un paciente pregunta quién ha visto su información, aquí tienes la respuesta.'],
        imagenes: [img('accesos', 'Quién vio cada ficha.')],
        ruta: '/accesos-ficha', menu: 'Consultas a fichas',
      },
      {
        id: 'examenes', permiso: 'examenes.crear', roles: GESTION, titulo: 'Revisa los exámenes de laboratorio', opcional: true,
        resumen: 'Ya viene un catálogo general. Agrega solo los exámenes que falten.',
        pasos: [
          'Entra a «Examenes Lab.».',
          'Pulsa una categoría para ver sus exámenes.',
          'Usa «+ Agregar categoria» o «+ Agregar examen» para añadir los tuyos.',
        ],
        imagenes: [img('examenes', 'Catálogo de exámenes de laboratorio.')],
        ruta: '/catalogo-examenes-laboratorio', menu: 'Examenes Lab.',
      },
    ],
  },
  {
    titulo: 'Tu perfil de doctor',
    descripcion: 'Comprueba tus datos y tu horario antes de atender.',
    pasos: [
      {
        id: 'mi-horario', permiso: 'horarios.crear', roles: ['doctor'], titulo: 'Revisa tu horario', hecho: 'horario',
        resumen: 'Solo te pueden dar citas en las horas que aparecen aquí.',
        pasos: [
          'Entra a «Mi Perfil» y revisa tus datos y las clínicas donde atiendes.',
          'En «Tu horario semanal» están tus bloques de todas las clínicas. Pulsa uno para cambiar el día o las horas, deshabilitarlo o eliminarlo; también puedes arrastrarlo.',
          'Para añadir uno, arrastra sobre un día vacío (o elige el día y las horas), revisa la sucursal y pulsa «+ Agregar bloque».',
        ],
        consejos: ['Si al cambiar un bloque quedan citas fuera del horario, te decimos cuáles son antes de guardar. Si continúas, pasan a «Por reagendar».', 'Si tu especialidad o tu teléfono están mal, pide a tu clínica que los corrija.'],
        imagenes: [img('perfil-doctor', 'Tus datos y tu horario semanal.')],
        ruta: '/portal-doctor/perfil', menu: 'Mi Perfil',
      },
      {
        id: 'mis-pacientes', permiso: 'citas.ver', roles: ['doctor'], titulo: 'Encuentra a tus pacientes', opcional: true,
        resumen: 'Todos los que atiendes, en cualquiera de tus clínicas.',
        pasos: [
          'Entra a «Mis pacientes».',
          'Busca por nombre, cédula o teléfono, o elige una clínica.',
          'Pulsa una barra de los gráficos (edad, sexo, última atención) para ver solo esos pacientes; púlsala otra vez para quitar el filtro.',
          'En «Cumpleaños», pulsa «Hoy» o el mes para ver quién cumple años. La pastilla con el pastel junto al nombre hace lo mismo.',
          'Mira cuándo lo atendiste por última vez y cuándo es su próxima cita. La pastilla «Por reagendar» (o la tarjeta del mismo nombre) te deja solo a los que tienen citas por reagendar contigo.',
          'Pulsa «Historial» para leer las consultas, recetas y órdenes que tú hiciste, en todas tus clínicas.',
          'Con «Ver citas» pasas a sus citas en la clínica donde has entrado.',
        ],
        consejos: ['Los filtros se suman: por ejemplo, «60 o más» y «Hace más de 6 meses» te muestra a quién conviene llamar.', '«Historial» es solo para leer. Para atender a un paciente de otra clínica, cierra sesión y entra eligiendo esa clínica.'],
        imagenes: [],
        ruta: '/portal-doctor/pacientes', menu: 'Mis pacientes',
      },
    ],
  },
  {
    titulo: 'Pacientes',
    descripcion: 'La ficha con los datos, los antecedentes y el historial de cada persona.',
    pasos: [
      {
        id: 'paciente-nuevo', permiso: 'pacientes.crear', roles: RECEPCION, titulo: 'Registra un paciente', hecho: 'paciente',
        resumen: 'Solo el nombre es obligatorio. Completa el resto cuando puedas.',
        pasos: [
          'Entra a «Pacientes» y pulsa «+ Nuevo paciente».',
          'Paso 1: nombre, cédula, fecha de nacimiento y sexo.',
          'Paso 2: teléfono y correo. Marca «Recibe WhatsApp» si lo usa.',
          'Paso 3: dirección. Con «Elegir en el mapa» marcas el punto exacto.',
          'Pulsa «Guardar paciente».',
          'Vuelve a abrir la ficha y, en la pestaña «Antecedentes», anota el tipo de sangre, las alergias, la medicación actual y las enfermedades.',
        ],
        consejos: ['Antes de crear a alguien, búscalo por cédula en la lista para no duplicarlo.'],
        imagenes: [img('paciente-nuevo', 'Ficha de un paciente nuevo.')],
        ruta: '/pacientes', menu: 'Pacientes',
      },
      {
        id: 'pacientes', roles: RECEPCION, titulo: 'Busca y contacta a un paciente', opcional: true,
        resumen: 'La lista tiene filtros por columna y las acciones de cada paciente.',
        pasos: [
          'Escribe en los filtros de la tabla: nombre, cédula o teléfono.',
          'Pulsa «Historial» para ver sus consultas anteriores.',
          'Pulsa el botón de WhatsApp para escribirle.',
          'En los tres puntos («Más acciones») puedes llamarlo, ver su dirección en el mapa o ver a sus familiares.',
        ],
        imagenes: [img('pacientes', 'Lista de pacientes con sus acciones.')],
        ruta: '/pacientes', menu: 'Pacientes',
      },
      {
        id: 'pacientes-doctor', roles: ['doctor'], titulo: 'Tus pacientes en la clínica', opcional: true,
        resumen: 'En «Pacientes» ves solo los que tienen alguna cita contigo.',
        pasos: [
          'Un paciente aparece en tu lista en cuanto tiene una cita contigo, aunque sea futura.',
          'Para darle cita a alguien que todavía no es tuyo, búscalo en «Nueva cita»: ahí están todos los de la clínica.',
          'Escribe en los filtros de la tabla y pulsa «Historial» para ver sus consultas anteriores.',
        ],
        imagenes: [img('pacientes', 'Lista de pacientes con sus acciones.')],
        ruta: '/pacientes', menu: 'Pacientes',
      },
      {
        id: 'portal', permiso: 'pacientes.acceso', roles: GESTION, titulo: 'Invita al paciente a su portal', opcional: true, hecho: 'portal',
        resumen: 'El paciente podrá ver sus citas, recetas y resultados por su cuenta.',
        pasos: [
          'Comprueba que la ficha tenga su correo.',
          'En «Pacientes», abre «Más acciones» en su fila.',
          'Pulsa «Invitar al portal». Le llega un correo con sus datos de acceso.',
        ],
        imagenes: [],
        ruta: '/pacientes', menu: 'Pacientes',
      },
    ],
  },
  {
    titulo: 'Citas',
    descripcion: 'La agenda: dar, buscar y cambiar citas.',
    pasos: [
      {
        id: 'cita-nueva', permiso: 'citas.crear', roles: [...RECEPCION, 'doctor'], titulo: 'Agenda una cita', hecho: 'cita',
        resumen: 'En tres pasos, y el sistema solo ofrece las horas libres.',
        pasos: [
          'Entra a «Citas» y pulsa «+ Nueva cita».',
          'Paso 1: elige la fecha en el calendario y busca al paciente. Los días tachados son los que el doctor no atiende en esa sucursal.',
          'Paso 2: elige la sucursal y el doctor. Los que salen en gris no atienden ese día.',
          'Paso 3: elige la hora y escribe el motivo. Tiene que estar dentro del horario del doctor y no haber pasado.',
          'Revisa el resumen y pulsa «Confirmar y guardar cita».',
        ],
        consejos: [
          'Si es una urgencia, marca «Es una urgencia»: así puedes elegir a un doctor fuera de su horario.',
          'Para reagendar, edita la cita y elígele otra fecha y hora. Si eres el doctor y ya no atiendes en su sucursal, puedes llevarla a otra sucursal donde sí atiendas.',
          'Para atender fuera de la clínica, marca «Visita a domicilio del paciente» y elige dónde es: una dirección del paciente u otro lugar en el mapa. Si no lo sabes, deja que el paciente lo indique desde el enlace que recibe por WhatsApp.',
          'Para atender por video, marca «Cita a distancia, por video». El paciente necesita acceso al portal.',
          'La «Tarifa de la consulta» sale de la del doctor para presencial, video o domicilio. Puedes cambiarla; el paciente la recibe en el correo de confirmación.',
        ],
        imagenes: [img('cita-nueva', 'Nueva cita: fecha, paciente y especialista.')],
        ruta: '/citas', menu: 'Citas',
      },
      {
        id: 'solicitudes', permiso: 'solicitudes.editar', roles: RECEPCION, titulo: 'Recibe citas de personas nuevas', opcional: true,
        resumen: 'Quien todavía no es paciente pide una cita por video o a domicilio desde la página de tu clínica, y tú decides si la aceptas.',
        pasos: [
          'Un administrador entra a «Solicitudes» y pulsa «Activar página».',
          'Comparte el enlace con «Copiar enlace», o imprime el «Cartel con QR».',
          'La campanita te avisa de cada solicitud. Revisa quién es, el motivo, si la quiere por video o a domicilio (con la dirección) y cuándo prefiere la cita.',
          'Pulsa «Aceptar y dar la cita»: se prepara su ficha y se abre «Nueva cita» ya llena. Elige el doctor y la hora, revisa la tarifa y guarda. Sin tarifa no se puede dar la cita: la persona la recibe en la confirmación, antes de la consulta.',
          'Si no puedes atenderla, pulsa «Rechazar» y escribe el motivo. Le llega por correo.',
        ],
        consejos: [
          'Si la cédula ya está registrada, se usa esa ficha y no se cambian sus datos. Si la fecha de nacimiento no coincide, llama antes de aceptar.',
          'Si cierras «Nueva cita» sin guardar, la solicitud sigue en «Pendientes».',
          'En «Aceptadas», «Ver cita» te lleva a la cita que se le dio, aunque luego la hayan movido.',
          'La página muestra «desde $...»: la tarifa más baja de los doctores de esa especialidad. Si ningún doctor tiene tarifa, solo dice que se confirma antes de la cita.',
        ],
        imagenes: [],
        ruta: '/solicitudes', menu: 'Solicitudes',
      },
      {
        id: 'agenda', roles: [...RECEPCION, 'doctor'], titulo: 'Consulta y cambia la agenda',
        resumen: 'La misma agenda en dos vistas: «Lista» y «Calendario».',
        pasos: [
          'En «Lista», filtra por fecha, sucursal, doctor o estado.',
          'Los gráficos también filtran: pulsa un estado, un paciente frecuente o los cumpleaños de hoy o del mes. Púlsalo otra vez para quitarlo, o usa «Ocultar gráficos» si quieres más espacio.',
          'En «Calendario», cambia entre «Día» y «Semana», y pulsa una cita para ver su detalle. En «Día», las horas libres de cada doctor salen en verde y las que no atiende, rayadas.',
          'Para cambiar la fecha, la hora o el estado, pulsa el lápiz. En el calendario también puedes arrastrar una cita pendiente a otra hora libre; en «Semana», además, a otro día, y si la dejas sobre las flechas cambia de semana. Las horas libres se ven en verde. Al pasar el ratón por una celda de «Semana» ves qué doctores atienden a esa hora y si tienen espacio. Recepción y administración pueden soltar la cita donde otro doctor tenga libre (en «Día», en su columna; en «Semana», la píldora dice a qué doctor pasa): se confirma antes y al paciente se le avisa del nuevo doctor. Al paciente le llega un correo con la nueva fecha, y puedes avisarle también por WhatsApp.',
          'Para enviar la ubicación de la sucursal al paciente, usa el botón de WhatsApp. Si la cita es a distancia, le manda el enlace de la videollamada; si es a domicilio, el de la visita.',
        ],
        consejos: ['En una visita a domicilio, el botón del punto de mapa muestra el lugar y, cuando el doctor sale, por dónde va. «Aproximado» quiere decir que el paciente no ha confirmado el punto.', 'Una cita «Vencida» ya pasó y sigue pendiente: ponle «Atendida», «No asistió» o una fecha nueva.', 'En una cita a distancia, el paciente entra con el enlace y su fecha de nacimiento, sin cuenta. Debajo de «A distancia» ves si ya lo abrió.', 'Si es una urgencia a distancia, marca las dos casillas: los dos pueden entrar en cuanto guardas la cita.'],
        imagenes: [img('agenda', 'Vista Lista.'), img('calendario', 'Vista Calendario.')],
        ruta: '/citas', menu: 'Citas',
      },
    ],
  },
  {
    titulo: 'Atiende al paciente',
    descripcion: 'Todo se registra desde la cita. Deja el cursor sobre un botón para ver su nombre.',
    pasos: [
      {
        id: 'signos', permiso: 'signos_vitales.crear', roles: [...CLINICO, 'recepcionista'], titulo: 'Anota los signos vitales', hecho: 'signos',
        resumen: 'Se toman antes de pasar a consulta.',
        pasos: [
          'En la lista de «Citas», pulsa «Signos vitales» en la fila del paciente. Si no ves el botón, está en los tres puntos («Más acciones»).',
          'Escribe la temperatura, el peso, la talla, la presión y la glucosa. Llena solo lo que midas.',
          'Pulsa «Registrar».',
        ],
        consejos: ['El sistema señala los valores fuera de lo normal. Es una ayuda: la valoración es siempre del médico.'],
        imagenes: [img('signos', 'Signos vitales de la cita.')],
        ruta: '/citas', menu: 'Citas',
      },
      {
        id: 'consulta', permiso: 'historia_clinica.crear', roles: CLINICO, titulo: 'Registra la consulta', hecho: 'consulta',
        resumen: 'Diagnóstico y tratamiento, con el historial del paciente a la mano.',
        pasos: [
          'En la fila de la cita, pulsa el botón «Consulta» (el de la tabla con papel).',
          'Revisa la pestaña «Antecedentes»: alergias, tipo de sangre y medicación actual. Si algo cambió, pulsa «Editar datos médicos».',
          'En la pestaña «Consulta», escribe el motivo, el diagnóstico, el tratamiento y tus notas.',
          'Pulsa «Registrar consulta».',
          'Si la cita es a distancia, pulsa «Entrar a la videollamada» (el botón de la cámara en la lista): queda en una esquina y puedes seguir escribiendo. Cinco minutos antes te avisa la campanita.',
          'Si es una visita a domicilio, pulsa el botón del punto de mapa en la lista. Al salir, «Voy en camino»: el paciente y recepción ven por dónde vas. Al llegar, «Llegué»: dejas de compartir tu ubicación.',
          'Al terminar, pulsa «Finalizar consulta». Si había videollamada, se cierra para los dos y ya no se puede volver a entrar. Con «Imprimir resumen» obtienes el PDF para el paciente.',
        ],
        imagenes: [img('consulta', 'Consulta médica.')],
        ruta: '/citas', menu: 'Citas',
      },
      {
        id: 'receta', permiso: 'historia_clinica.crear', roles: CLINICO, titulo: 'Haz una receta', opcional: true, hecho: 'receta',
        resumen: 'El paciente también la ve en su portal.',
        pasos: [
          'En la consulta, abre la pestaña «Recetas» y pulsa «+ Nueva receta».',
          'Escribe el medicamento, la dosis, la frecuencia y la duración.',
          'Usa «+ Agregar medicamento» si son varios.',
          'Pulsa «Registrar receta».',
          'Para mandársela al paciente, pulsa el botón de WhatsApp de la receta. Le llega un enlace que vence en 7 días y que abre con su fecha de nacimiento.',
          'Debajo de la receta ves si ya abrió el enlace, y puedes anularlo.',
        ],
        imagenes: [img('receta', 'Receta con sus medicamentos.')],
        ruta: '/citas', menu: 'Citas',
      },
      {
        id: 'laboratorio', permiso: 'historia_clinica.crear', roles: CLINICO, titulo: 'Pide exámenes de laboratorio', opcional: true, hecho: 'laboratorio',
        resumen: 'Se crea la orden y después se anotan los resultados en ella.',
        pasos: [
          'En la fila de la cita, abre los tres puntos («Más acciones»), elige «Exámenes de laboratorio» y pulsa «+ Nueva orden».',
          'Elige los exámenes y pulsa «Registrar orden».',
          'Con el botón de WhatsApp de la orden le mandas al paciente un enlace para verla y descargarla en PDF.',
          'Cuando lleguen los resultados, edita la orden, escríbelos y cambia el estado.',
        ],
        imagenes: [img('laboratorio', 'Orden de laboratorio.')],
        ruta: '/citas', menu: 'Citas',
      },
    ],
  },
  {
    titulo: 'Campañas y reportes',
    descripcion: 'Jornadas fuera de la clínica y números para decidir.',
    pasos: [
      {
        id: 'campanas', permiso: 'campanas.crear', roles: GESTION, titulo: 'Organiza una campaña médica', opcional: true, hecho: 'campana',
        resumen: 'Visitas a oficinas, escuelas o eventos, con sus propios doctores y citas.',
        pasos: [
          'Entra a «Campañas» y pulsa «+ Nueva campaña».',
          'Escribe el nombre, el lugar y las fechas, y guarda.',
          'Invita a los doctores y marca quién confirma.',
          'Envíala a revisión. Cuando esté aprobada, se le pueden dar citas.',
          'Márcala en curso al empezar y finalízala al terminar.',
        ],
        imagenes: [img('campanas', 'Campañas y su estado.')],
        ruta: '/campanas', menu: 'Campañas',
      },
      {
        id: 'reportes', roles: GESTION, titulo: 'Consulta los reportes', opcional: true,
        resumen: 'Citas, campañas, diagnósticos, medicamentos, laboratorios y mapa de calor.',
        pasos: [
          'Abre «Reportes» en el menú y elige uno.',
          'Define la sucursal y las fechas, y pulsa «Buscar».',
          'Según el reporte, pulsa «Ver PDF» o exporta a Excel.',
        ],
        imagenes: [img('reportes', 'Reporte de citas por sucursal y fechas.')],
        ruta: '/reportes/citas', menu: 'Reportes > Citas',
      },
    ],
  },
  {
    titulo: 'Administra la plataforma',
    descripcion: 'Solo para el super administrador.',
    pasos: [
      {
        id: 'auditoria', roles: ['super'], titulo: 'Revisa accesos y errores', opcional: true,
        resumen: '«Auditoria» dice quién entró y cuánto tiempo estuvo. «Logs» guarda errores y operaciones rechazadas.',
        pasos: [
          'En «Auditoria», elige el usuario y las fechas, y pulsa «Buscar».',
          'Si ves una sesión que no debería estar abierta, selecciónala y ciérrala.',
          'En «Logs», busca por fecha, tipo o mensaje, y pulsa un registro para ver el detalle.',
          'Con «Retención» decides cuántos días se guardan.',
        ],
        imagenes: [img('auditoria', 'Auditoría de sesiones.')],
        ruta: '/auditoria', menu: 'Auditoria',
      },
      {
        id: 'roles', roles: ['super'], titulo: 'Define qué puede hacer cada rol', opcional: true,
        resumen: 'Los roles son los mismos en todas las clínicas. Un cambio aplica de inmediato.',
        pasos: [
          'Entra a «Roles y permisos» y elige un rol de la lista.',
          'Marca lo que puede hacer en cada módulo. Sin «Ver», no entra a esa pantalla.',
          'Si hace falta, marca «Exigir la verificación en dos pasos».',
          'En la pestaña «Menú por rol» comparas todos los roles a la vez y marcas qué opciones del menú ve cada uno.',
          'Pulsa «Guardar permisos».',
          'Para un puesto nuevo, pulsa «+ Nuevo rol», ponle nombre y copia los permisos del rol que más se parezca.',
        ],
        consejos: [
          'Un rol que ya no se usa se desactiva. Solo se puede eliminar si nadie lo tiene.',
          'En el portal del paciente no hay permisos que elegir: ve solo sus propios datos.',
        ],
        imagenes: [img('roles', 'Permisos de un rol.'), img('roles-menu', 'Menú que ve cada rol.')],
        ruta: '/roles-permisos', menu: 'Roles y permisos',
      },
      {
        id: 'intentos', roles: ['super'], titulo: 'Controla los intentos de ingreso', opcional: true,
        resumen: 'Cuántas veces se puede fallar la contraseña y cuánto hay que esperar después. Vale para todas las clínicas.',
        pasos: [
          'Entra a «Intentos de ingreso».',
          'Fija los intentos permitidos y el tiempo de bloqueo, y pulsa «Guardar». Con 0 minutos, el bloqueo dura hasta que alguien lo quite.',
          'Abajo ves quién está bloqueado ahora y hasta cuándo. Pulsa «Desbloquear» para que entre ya.',
        ],
        consejos: ['Una clínica suele compartir la conexión a internet: no pongas muy bajo el tope por conexión.'],
        imagenes: [img('intentos', 'Límites y cuentas bloqueadas.')],
        ruta: '/intentos-ingreso', menu: 'Intentos de ingreso',
      },
      {
        id: 'politicas', roles: ['super'], titulo: 'Define contraseñas y textos legales', opcional: true,
        resumen: 'Reglas que se aplican a los usuarios de todas las clínicas.',
        pasos: [
          'En «Politica de password», fija la longitud y los caracteres obligatorios.',
          'En «Términos y privacidad», mira quién aceptó cada documento.',
          'Para cambiar un texto, abre la pestaña «Textos», edítalo, guarda el borrador y pulsa «Publicar...».',
        ],
        consejos: [
          'Al publicar los términos o la privacidad, todos los usuarios tienen que aceptarlos otra vez al entrar.',
          '«Consulta a distancia» es voluntaria: el paciente la ve en su portal cuando la publicas, y la autoriza antes de entrar a una videollamada.',
        ],
        imagenes: [img('legales', 'Quién aceptó los términos y la privacidad.')],
        ruta: '/legales', menu: 'Términos y privacidad',
      },
    ],
  },
  {
    titulo: 'Tu portal de paciente',
    descripcion: 'Tus datos, tus consultas y quién puede ver tu historial.',
    pasos: [
      {
        id: 'mi-perfil', roles: ['paciente'], titulo: 'Completa tus datos', hecho: 'mi_perfil',
        resumen: 'Con tu teléfono y tu dirección al día, la clínica puede avisarte de tus citas.',
        pasos: [
          'Entra a «Mi Perfil» y revisa tu nombre, fecha de nacimiento y teléfono.',
          'Marca «Recibe WhatsApp» si lo usas.',
          'Escribe tu tipo de sangre, tus alergias y los medicamentos que tomas, y agrega tu dirección.',
          'Guarda los cambios.',
        ],
        consejos: ['La cédula solo la puede corregir la clínica.'],
        imagenes: [img('mi-perfil', 'Tus datos personales.')],
        ruta: '/portal/perfil', menu: 'Mi Perfil',
      },
      {
        id: 'mi-familiar', roles: ['paciente'], titulo: 'Agrega a un familiar', hecho: 'mi_familiar',
        resumen: 'Es la persona a la que llamará la clínica si no puede hablar contigo.',
        pasos: [
          'En «Mi Perfil», baja hasta «Familiares».',
          'Pulsa «+ Agregar familiar» y escribe su nombre, teléfono y parentesco.',
          'Pulsa «Guardar familiar» y, al final de la página, «Guardar cambios».',
        ],
        imagenes: [],
        ruta: '/portal/perfil', menu: 'Mi Perfil',
      },
      {
        id: 'mis-citas', roles: ['paciente'], titulo: 'Mira tus citas y resultados',
        resumen: 'Tus consultas de todas las clínicas donde te atiendes.',
        pasos: [
          'Entra a «Mis Citas».',
          'Pulsa una consulta de la lista para ver su detalle.',
          'Abajo, cambia de pestaña: signos vitales, recetas, laboratorio y evaluación.',
        ],
        consejos: [
          'Si el doctor te visita a domicilio, abre «Ver en el mapa» o el enlace que recibiste: confirma dónde es y, ese día, mira por dónde viene. En el mapa están su foto, su teléfono y a qué distancia está.',
          'Si tienes una consulta a distancia, entra con el enlace que recibiste o desde aquí: arriba aparece «Entrar a la videollamada». Puedes entrar desde 15 minutos antes (si es una urgencia, enseguida), hasta que el doctor finalice la consulta.',
          'La primera vez te pedirá autorizarla en «Mis Clinicas» y permitir la cámara y el micrófono.',
          'Para pedir, cambiar o cancelar una cita, comunícate con tu clínica.',
        ],
        imagenes: [img('mis-citas', 'Tus consultas y su detalle.')],
        ruta: '/portal/citas', menu: 'Mis Citas',
      },
      {
        id: 'mis-clinicas', roles: ['paciente'], titulo: 'Decide si compartes tu historial', opcional: true,
        resumen: 'Si te atiendes en varias clínicas, tú decides cuáles comparten tu información.',
        pasos: [
          'Entra a «Mis Clinicas».',
          'Pulsa el botón de la clínica para pedir el cambio.',
          'Confírmalo desde el correo que te llega.',
        ],
        consejos: [
          'Puedes dejar de compartir cuando quieras, desde la misma pantalla.',
          'Si aparece «Mis autorizaciones», ahí decides si aceptas consultas a distancia y que se graben.',
        ],
        imagenes: [img('mis-clinicas', 'Clínicas donde tienes expediente.')],
        ruta: '/portal/clinicas', menu: 'Mis Clinicas',
      },
    ],
  },
];

export const NOMBRE_ROL: Record<RolGuia, string> = {
  super: 'super administrador',
  admin: 'administrador',
  recepcionista: 'recepcionista',
  doctor: 'doctor',
  paciente: 'paciente',
  otro: 'parte del equipo',
};

// El mismo criterio que el menu: el portal de paciente o doctor manda sobre
// ser super administrador.
export function rolGuia(u: Usuario | null): RolGuia {
  if (u?.rol === 'paciente' || u?.rol === 'doctor') return u.rol as RolGuia;
  if (u?.es_super_admin) return 'super';
  return u?.rol === 'recepcionista' ? 'recepcionista' : u?.rol === 'admin' ? 'admin' : 'otro';
}

export function guiaPara(rol: RolGuia, puede: (permiso: string) => boolean): SeccionGuia[] {
  // Un rol creado en Roles y permisos parte de la guia del administrador.
  const base = rol === 'otro' ? 'admin' : rol;
  const permitido = (p: PasoGuia) => {
    const permiso = p.permiso ?? PERMISO_DE_RUTA[p.ruta ?? ''];
    return rol === 'paciente' || !permiso || puede(permiso);
  };
  return GUIA
    .map((s) => ({ ...s, pasos: s.pasos.filter((p) => p.roles.includes(base) && permitido(p)) }))
    .filter((s) => s.pasos.length);
}
