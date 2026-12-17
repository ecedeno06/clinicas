const router = require('express').Router();
const ctrl = require('../controllers/portalPaciente.controller');
const { requireAuth, requireRol } = require('../middleware/auth');

// Portal del paciente: unicas rutas a las que el rol 'paciente' tiene
// acceso -- ver portalPaciente.controller.js. Sin requireEmpresa: la
// sesion de un paciente no tiene clinica activa (agrega todas las que lo
// autorizan), asi que ningun controller de aqui usa req.empresaId.
router.use(requireAuth, requireRol('paciente'));

router.get('/perfil', ctrl.perfil);
router.put('/perfil', ctrl.actualizar);
router.get('/citas', ctrl.citas);
router.get('/citas/:citaId/signos-vitales', ctrl.signosVitalesDeCita);
router.get('/citas/:citaId/recetas', ctrl.recetasDeCita);
router.get('/citas/:citaId/laboratorio', ctrl.laboratorioDeCita);
router.get('/citas/:citaId/videollamada', ctrl.estadoVideollamada);
router.post('/citas/:citaId/videollamada', ctrl.entrarVideollamada);
router.get('/consentimientos', ctrl.consentimientos);
router.post('/consentimientos/:documento', ctrl.cambiarConsentimiento);
router.get('/clinicas', ctrl.clinicas);
router.post('/clinicas/:empresaId/solicitar-revocacion', ctrl.solicitarRevocacion);
router.post('/clinicas/:empresaId/solicitar-consentimiento', ctrl.solicitarConsentimiento);

module.exports = router;
