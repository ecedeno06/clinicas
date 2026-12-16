const router = require('express').Router();
const ctrl = require('../controllers/pacientes.controller');
const antecedentesCtrl = require('../controllers/pacienteAntecedentes.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');
const { registrarAcceso } = require('../utils/accesosFicha');

// Este router es de gestion clinica (staff): el rol 'paciente' no accede
// aqui, solo a su propio portal (ver portalPaciente.routes.js).
router.use(requireAuth, requireEmpresa);

router.get('/', requirePermiso('pacientes.ver', 'citas.ver', 'dashboard.ver'), registrarAcceso('lista'), ctrl.listar);
router.get('/buscar', requirePermiso('pacientes.ver', 'citas.ver'), registrarAcceso('ficha'), ctrl.buscarPorIdentificacion);
router.get('/:id', requirePermiso('pacientes.ver', 'citas.ver'), registrarAcceso('ficha'), ctrl.obtener);
router.get('/:id/historial', requirePermiso('historial.ver'), registrarAcceso('historial'), ctrl.historial);
router.get('/:id/signos-vitales-historial', requirePermiso('signos_vitales.ver'), registrarAcceso('signos'), ctrl.signosVitalesHistorial);
router.get('/:id/laboratorio-historial', requirePermiso('historial.ver', 'historia_clinica.ver'), registrarAcceso('laboratorio'), ctrl.laboratorioHistorial);
router.get('/:id/recetas-historial', requirePermiso('historial.ver', 'historia_clinica.ver'), registrarAcceso('recetas'), ctrl.recetasHistorial);
// Antecedentes patologicos del paciente (catalogo global, migracion 036):
// ademas del permiso, editar/eliminar un
// antecedente puntual esta restringido a quien lo creo -- ver
// paciente-antecedentes/:id en pacienteAntecedentes.routes.js.
router.get('/:id/antecedentes', requirePermiso('antecedentes.ver'), registrarAcceso('antecedentes'), antecedentesCtrl.listar);
router.post('/:id/antecedentes', requirePermiso('antecedentes.crear'), antecedentesCtrl.crear);
router.post('/', requirePermiso('pacientes.crear'), ctrl.crear);
// Un paciente que YA es usuario del ecosistema (usuario_id, sin importar
// en que clinica se invito) solo lo puede modificar el propio paciente
// (portal-paciente.routes.js, ruta separada) o el super admin -- el staff
// normal puede seguir editando un paciente que todavia no tiene acceso al
// portal en ninguna clinica. El chequeo puntual (depende del registro, no
// solo del rol) vive dentro de ctrl.actualizar().
router.put('/:id', requirePermiso('pacientes.editar'), ctrl.actualizar);
// Excepcion a lo anterior: tipo de sangre, alergias y medicacion actual los
// puede corregir quien edita consultas, tenga o no portal el paciente.
router.put('/:id/ficha-medica', requirePermiso('historia_clinica.editar'), ctrl.actualizarFichaMedica);
router.delete('/:id', requirePermiso('pacientes.eliminar'), ctrl.eliminar);
router.post('/:id/invitar', requirePermiso('pacientes.acceso'), ctrl.invitar);
router.delete('/:id/invitar', requirePermiso('pacientes.acceso'), ctrl.desinvitar);
// Corregir el correo de LOGIN (no el de contacto) es mas sensible que
// invitar/resetear password -- tiene su propio permiso.
router.put('/:id/correo-acceso', requirePermiso('pacientes.datos_acceso'), ctrl.cambiarCorreoAcceso);
router.post('/:id/resetear-password', requirePermiso('pacientes.acceso'), ctrl.resetearPassword);
router.post('/:id/consentimiento-datos', requirePermiso('pacientes.datos_acceso'), ctrl.solicitarConsentimientoDatos);
router.delete('/:id/consentimiento-datos', requirePermiso('pacientes.datos_acceso'), ctrl.rechazarConsentimientoDatos);

module.exports = router;
