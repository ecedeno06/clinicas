const router = require('express').Router();
const ctrl = require('../controllers/citas.controller');
const historiaCtrl = require('../controllers/historiasClinicas.controller');
const signosVitalesCtrl = require('../controllers/signosVitales.controller');
const recetasCtrl = require('../controllers/recetas.controller');
const laboratorioCtrl = require('../controllers/laboratorio.controller');
const videollamadaCtrl = require('../controllers/videollamada.controller');
const visitaCtrl = require('../controllers/visitaDomicilio.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');
const { soloCitaPropia } = require('../middleware/citaPropia');
const { registrarAcceso } = require('../utils/accesosFicha');

// Leer queda abierto a toda la clinica; escribir, solo en la cita propia.
const citaPropia = soloCitaPropia('cita', 'citaId');

// Router de gestion clinica (staff): el rol 'paciente' no accede aqui.
router.use(requireAuth, requireEmpresa);

router.get('/', requirePermiso('citas.ver', 'dashboard.ver', 'campanas.ver', 'reportes.ver'), ctrl.listar);
router.get('/:id', requirePermiso('citas.ver'), ctrl.obtener);
// 'doctor' puede crear -- el controller (crear()) fuerza doctor_id al
// propio, ignorando cualquier otro que venga en el body.
router.post('/', requirePermiso('citas.crear'), ctrl.crear);
// 'doctor' puede actualizar -- el controller (actualizar()) restringe a
// que solo sea una cita propia.
router.put('/:id', requirePermiso('citas.editar'), ctrl.actualizar);
router.delete('/:id', requirePermiso('citas.eliminar'), ctrl.eliminar);

// Videollamada de una cita virtual. El controller exige ademas ser el doctor de la cita.
router.get('/videollamada/disponible', requirePermiso('citas.ver'), videollamadaCtrl.disponible);
router.get('/:citaId/videollamada', requirePermiso('historia_clinica.crear'), videollamadaCtrl.estado);
router.post('/:citaId/videollamada/enlace', requirePermiso('citas.editar'), citaPropia, videollamadaCtrl.renovarEnlace);
router.post('/:citaId/videollamada', requirePermiso('historia_clinica.crear'), videollamadaCtrl.entrar);

// Visita a domicilio: el lugar y el viaje del doctor.
const deSuDoctor = [requirePermiso('citas.editar'), visitaCtrl.citaConVisita(true)];
router.get('/:citaId/visita', requirePermiso('citas.ver'), visitaCtrl.citaConVisita(false), visitaCtrl.ver);
router.get('/:citaId/visita/doctor', requirePermiso('citas.ver'), visitaCtrl.citaConVisita(false), visitaCtrl.doctor);
router.post('/:citaId/visita/enlace', requirePermiso('citas.editar'), visitaCtrl.citaConVisita(false), visitaCtrl.renovarEnlace);
router.post('/:citaId/visita/salir', deSuDoctor, visitaCtrl.salir);
router.delete('/:citaId/visita/salir', deSuDoctor, visitaCtrl.cancelarSalida);
router.post('/:citaId/visita/llegar', deSuDoctor, visitaCtrl.llegar);
router.post('/:citaId/visita/ubicacion', deSuDoctor, visitaCtrl.ubicacion);

// Historia clinica de una cita puntual: confidencial, solo admin y doctor.
router.get('/:citaId/historia', requirePermiso('historia_clinica.ver'), registrarAcceso('consulta', 'cita'), historiaCtrl.obtenerPorCita);
router.post('/:citaId/historia', requirePermiso('historia_clinica.crear'), citaPropia, historiaCtrl.crear);
router.put('/:citaId/historia', requirePermiso('historia_clinica.editar'), citaPropia, historiaCtrl.actualizar);

// Signos vitales de una cita puntual: los toma recepcion/enfermeria al llegar
// el paciente, independiente de si el doctor ya creo la historia clinica.
router.get('/:citaId/signos-vitales', requirePermiso('signos_vitales.ver'), registrarAcceso('signos', 'cita'), signosVitalesCtrl.obtenerPorCita);
router.post('/:citaId/signos-vitales', requirePermiso('signos_vitales.crear'), citaPropia, signosVitalesCtrl.crear);
router.put('/:citaId/signos-vitales', requirePermiso('signos_vitales.editar'), citaPropia, signosVitalesCtrl.actualizar);

// Recetas de una cita puntual: confidencial, solo admin y doctor (igual que
// la historia clinica). Una cita puede tener varias recetas.
router.get('/:citaId/recetas', requirePermiso('historia_clinica.ver'), registrarAcceso('recetas', 'cita'), recetasCtrl.listarPorCita);
router.post('/:citaId/recetas', requirePermiso('historia_clinica.crear'), citaPropia, recetasCtrl.crear);

// Ordenes de laboratorio de una cita puntual: confidencial, solo admin y
// doctor (igual que recetas). Una cita puede tener varias ordenes.
router.get('/:citaId/laboratorio', requirePermiso('historia_clinica.ver'), registrarAcceso('laboratorio', 'cita'), laboratorioCtrl.listarPorCita);
router.post('/:citaId/laboratorio', requirePermiso('historia_clinica.crear'), citaPropia, laboratorioCtrl.crear);

module.exports = router;
