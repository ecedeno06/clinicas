import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { superAdminGuard } from './core/guards/super-admin.guard';
import { permisoGuard } from './core/guards/permiso.guard';
import { LayoutComponent } from './features/layout/layout.component';
import { LoginComponent } from './features/login/login.component';
import { RestablecerPasswordComponent } from './features/restablecer-password/restablecer-password.component';
import { ConfirmarCambioEmailComponent } from './features/confirmar-cambio-email/confirmar-cambio-email.component';
import { ConsentimientoDatosComponent } from './features/consentimiento-datos/consentimiento-datos.component';
import { Recuperar2faComponent } from './features/recuperar-2fa/recuperar-2fa.component';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { PacientesComponent } from './features/pacientes/pacientes.component';
import { DoctoresComponent } from './features/doctores/doctores.component';
import { EspecialidadesComponent } from './features/especialidades/especialidades.component';
import { CitasComponent } from './features/citas/citas.component';
import { UsuariosComponent } from './features/usuarios/usuarios.component';
import { EmpresasComponent } from './features/empresas/empresas.component';
import { CatalogoAntecedentesComponent } from './features/catalogo-antecedentes/catalogo-antecedentes.component';
import { PoliticaPasswordComponent } from './features/politica-password/politica-password.component';
import { AuditoriaComponent } from './features/auditoria/auditoria.component';
import { LogsComponent } from './features/logs/logs.component';
import { CatalogoExamenesLaboratorioComponent } from './features/catalogo-examenes-laboratorio/catalogo-examenes-laboratorio.component';
import { SucursalesComponent } from './features/sucursales/sucursales.component';
import { CampanasComponent } from './features/campanas/campanas.component';
import { ReporteCampanasComponent } from './features/reportes/reporte-campanas/reporte-campanas.component';
import { ReporteCitasComponent } from './features/reportes/reporte-citas/reporte-citas.component';
import { ReporteDiagnosticosComponent } from './features/reportes/reporte-diagnosticos/reporte-diagnosticos.component';
import { ReporteMedicamentosComponent } from './features/reportes/reporte-medicamentos/reporte-medicamentos.component';
import { ReporteLaboratoriosComponent } from './features/reportes/reporte-laboratorios/reporte-laboratorios.component';
import { ReporteMapaCalorDiagnosticosComponent } from './features/reportes/reporte-mapa-calor-diagnosticos/reporte-mapa-calor-diagnosticos.component';
import { PerfilPacienteComponent } from './features/portal-paciente/perfil-paciente.component';
import { MisClinicasComponent } from './features/portal-paciente/mis-clinicas.component';
import { CitasPacienteComponent } from './features/portal-paciente/citas-paciente.component';
import { PerfilDoctorComponent } from './features/portal-doctor/perfil-doctor.component';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  { path: 'restablecer-password', component: RestablecerPasswordComponent },
  // Corto y sin signos, para que WhatsApp lo marque entero.
  { path: 'clave/:token', component: RestablecerPasswordComponent },
  { path: 'confirmar-cambio-email', component: ConfirmarCambioEmailComponent },
  { path: 'consentimiento-datos', component: ConsentimientoDatosComponent },
  { path: 'recuperar-2fa', component: Recuperar2faComponent },
  { path: 'v/:token', loadComponent: () => import('./features/videollamada-paciente/videollamada-paciente.component').then((m) => m.VideollamadaPacienteComponent) },
  { path: 'm/:token', loadComponent: () => import('./features/visita-paciente/visita-paciente.component').then((m) => m.VisitaPacienteComponent) },
  { path: 'c/:codigo', loadComponent: () => import('./features/pedir-cita/pedir-cita.component').then((m) => m.PedirCitaComponent) },
  { path: 'd/:token', loadComponent: () => import('./features/documento-compartido/documento-compartido.component').then((m) => m.DocumentoCompartidoComponent) },
  // Los primeros enlaces que se enviaron: /documento#token.
  { path: 'documento', loadComponent: () => import('./features/documento-compartido/documento-compartido.component').then((m) => m.DocumentoCompartidoComponent) },
  { path: 'terminos', data: { documento: 'terminos' }, loadComponent: () => import('./features/documento-legal/documento-legal.component').then((m) => m.DocumentoLegalComponent) },
  { path: 'privacidad', data: { documento: 'privacidad' }, loadComponent: () => import('./features/documento-legal/documento-legal.component').then((m) => m.DocumentoLegalComponent) },
  {
    path: '',
    component: LayoutComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', component: DashboardComponent, canActivate: [permisoGuard], data: { permiso: 'dashboard.ver' } },
      { path: 'citas', component: CitasComponent, canActivate: [permisoGuard], data: { permiso: 'citas.ver' } },
      { path: 'solicitudes', canActivate: [permisoGuard], data: { permiso: 'solicitudes.ver' }, loadComponent: () => import('./features/solicitudes/solicitudes.component').then((m) => m.SolicitudesComponent) },
      { path: 'pacientes', component: PacientesComponent, canActivate: [permisoGuard], data: { permiso: 'pacientes.ver' } },
      { path: 'doctores', component: DoctoresComponent, canActivate: [permisoGuard], data: { permiso: 'doctores.ver' } },
      { path: 'especialidades', component: EspecialidadesComponent, canActivate: [permisoGuard], data: { permiso: 'especialidades.ver' } },
      { path: 'usuarios', component: UsuariosComponent, canActivate: [permisoGuard], data: { permiso: 'usuarios.ver' } },
      { path: 'sucursales', component: SucursalesComponent, canActivate: [permisoGuard], data: { permiso: 'sucursales.ver' } },
      { path: 'campanas', component: CampanasComponent, canActivate: [permisoGuard], data: { permiso: 'campanas.ver' } },
      { path: 'reportes/campanas', component: ReporteCampanasComponent, canActivate: [permisoGuard], data: { permiso: 'reportes.ver' } },
      { path: 'reportes/citas', component: ReporteCitasComponent, canActivate: [permisoGuard], data: { permiso: 'reportes.ver' } },
      { path: 'reportes/diagnosticos', component: ReporteDiagnosticosComponent, canActivate: [permisoGuard], data: { permiso: 'reportes.ver' } },
      { path: 'reportes/medicamentos', component: ReporteMedicamentosComponent, canActivate: [permisoGuard], data: { permiso: 'reportes.ver' } },
      { path: 'reportes/laboratorios', component: ReporteLaboratoriosComponent, canActivate: [permisoGuard], data: { permiso: 'reportes.ver' } },
      { path: 'reportes/mapa-calor-diagnosticos', component: ReporteMapaCalorDiagnosticosComponent, canActivate: [permisoGuard], data: { permiso: 'reportes.ver' } },
      { path: 'empresas', component: EmpresasComponent, canActivate: [superAdminGuard] },
      { path: 'catalogo-antecedentes', component: CatalogoAntecedentesComponent, canActivate: [superAdminGuard] },
      { path: 'politica-password', component: PoliticaPasswordComponent, canActivate: [superAdminGuard] },
      { path: 'auditoria', component: AuditoriaComponent, canActivate: [superAdminGuard] },
      { path: 'logs', component: LogsComponent, canActivate: [superAdminGuard] },
      { path: 'legales', canActivate: [superAdminGuard], loadComponent: () => import('./features/legales/legales.component').then((m) => m.LegalesComponent) },
      { path: 'roles-permisos', canActivate: [superAdminGuard], canDeactivate: [(c: { puedeSalir(): Promise<boolean> }) => c.puedeSalir()], loadComponent: () => import('./features/roles-permisos/roles-permisos.component').then((m) => m.RolesPermisosComponent) },
      { path: 'intentos-ingreso', canActivate: [superAdminGuard], loadComponent: () => import('./features/intentos-ingreso/intentos-ingreso.component').then((m) => m.IntentosIngresoComponent) },
      { path: 'accesos-ficha', canActivate: [permisoGuard], data: { permiso: 'accesos.ver' }, loadComponent: () => import('./features/accesos-ficha/accesos-ficha.component').then((m) => m.AccesosFichaComponent) },
      { path: 'guia', loadComponent: () => import('./features/guia/guia.component').then((m) => m.GuiaComponent) },
      { path: 'catalogo-examenes-laboratorio', component: CatalogoExamenesLaboratorioComponent, canActivate: [permisoGuard], data: { permiso: 'examenes.ver' } },
      { path: 'portal/perfil', component: PerfilPacienteComponent },
      { path: 'portal/citas', component: CitasPacienteComponent },
      { path: 'portal/clinicas', component: MisClinicasComponent },
      { path: 'portal-doctor/perfil', component: PerfilDoctorComponent },
      { path: 'portal-doctor/pacientes', canActivate: [permisoGuard], data: { permiso: 'citas.ver' }, loadComponent: () => import('./features/portal-doctor/mis-pacientes/mis-pacientes.component').then((m) => m.MisPacientesComponent) },
    ],
  },
  { path: '**', redirectTo: '' },
];
