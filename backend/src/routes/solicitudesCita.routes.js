const router = require('express').Router();
const ctrl = require('../controllers/solicitudesCita.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');

// Solicitudes de cita que llegan por la pagina publica (pedirCita.routes.js).
router.use(requireAuth, requireEmpresa);

router.get('/pagina', requirePermiso('solicitudes.ver'), ctrl.verPagina);
// Publicarla es una decision de la clinica, como sus sucursales.
router.put('/pagina', requirePermiso('sucursales.editar'), ctrl.guardarPagina);

router.get('/', requirePermiso('solicitudes.ver'), ctrl.listar);
router.get('/:id', ctrl.idValido, requirePermiso('solicitudes.ver'), ctrl.obtener);
// Aceptar termina en una cita.
router.post('/:id/paciente', ctrl.idValido, requirePermiso('solicitudes.editar'), requirePermiso('citas.crear'), ctrl.prepararPaciente);
router.post('/:id/rechazar', ctrl.idValido, requirePermiso('solicitudes.editar'), ctrl.rechazar);

module.exports = router;
