import { MontoDirective } from '../../core/directives/monto.directive';
import { Component, HostListener, OnInit, ViewChild, signal, computed, inject, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { FormArray, FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { CitasService } from '../../core/services/citas.service';
import { PacientesService } from '../../core/services/pacientes.service';
import { BloqueClinica, DoctoresService } from '../../core/services/doctores.service';
import { SucursalesService } from '../../core/services/sucursales.service';
import { CampanasService } from '../../core/services/campanas.service';
import { EspecialidadesService } from '../../core/services/especialidades.service';
import { AuthService } from '../../core/services/auth.service';
import { CategoriasAntecedentesService } from '../../core/services/categoriasAntecedentes.service';
import { AntecedentesPatologicosService } from '../../core/services/antecedentesPatologicos.service';
import { PacienteAntecedentesService } from '../../core/services/pacienteAntecedentes.service';
import { CategoriasExamenesLaboratorioService } from '../../core/services/categoriasExamenesLaboratorio.service';
import { ExamenesLaboratorioCatalogoService } from '../../core/services/examenesLaboratorioCatalogo.service';
import { EstadoVideollamada, SalaVideollamada, Campana, CampanaDoctor, Cita, Disponibilidad, Doctor, Especialidad, EstadoCita, EstadoCitaMostrado, EstadoLaboratorio, ExamenLaboratorio, FamiliarPaciente, FranjaHoraria, HistoriaClinica, OrdenLaboratorio, Paciente, PacienteAntecedente, Receta, SignosVitales, Sucursal, CategoriaAntecedente, AntecedentePatologico, CategoriaExamenLaboratorio, ExamenLaboratorioCatalogo } from '../../core/models/models';
import { clasificarImc } from '../../core/utils/imc.util';
import { clasificarPresion } from '../../core/utils/presion.util';
import { clasificarGlucosa } from '../../core/utils/glucosa.util';
import { clasificarTemperatura } from '../../core/utils/temperatura.util';
import { combinar12, combinarHoraFin12, formatoAmPm, HORAS_12, MINUTOS_60, partes12 } from '../../core/utils/hora12.util';
import { TIPOS_SANGRE } from '../../core/utils/fichaMedica.util';
import { hoyISO, yaPaso } from '../../core/utils/fecha.util';
import { BuscadorAntecedenteComponent } from '../../core/components/buscador-antecedente/buscador-antecedente.component';
import { BuscadorPacienteComponent } from '../../core/components/buscador-paciente/buscador-paciente.component';
import { PacienteRapidoFormComponent } from '../../core/components/paciente-rapido-form/paciente-rapido-form.component';
import { extraerLatLng } from '../../core/components/mapa-selector/mapa-selector.component';
import { puedeAvisarPorWhatsapp, puedeCompartirUbicacionCita, whatsappUrlUbicacionCita } from '../../core/utils/compartirUbicacionCita.util';
import { direccionPrincipal } from '../../core/utils/direccion.util';
import { generarPdf, encabezadoClinica, formatoFechaCorta } from '../../core/utils/pdf.util';
import { ContextoDocumento, pdfOrdenLaboratorio, pdfReceta } from '../../core/utils/documentosPdf.util';
import { DocumentosCompartidosService, EnlaceDocumento, TipoDocumento } from '../../core/services/documentosCompartidos.service';
import { EstadoEnlaceComponent } from '../../core/components/estado-enlace/estado-enlace.component';
import { TDocumentDefinitions } from 'pdfmake/interfaces';
import { MiniCalendarioMesComponent } from './calendario/mini-calendario-mes.component';
import { CalendarioDiaComponent, CeldaVaciaClick } from './calendario/calendario-dia.component';
import { BloqueSemana, CalendarioSemanaComponent, CitaMovida, CeldaSemanaClick } from './calendario/calendario-semana.component';
import { CitaDetallePopoverComponent } from './calendario/cita-detalle-popover.component';
import { colorEstadoCita, estadoEfectivo, iniciales, minutosDesdeMedianoche } from './calendario/calendario.util';
import { CitasIndicadoresComponent, FiltroCumple, PacienteElegido, cumpleEn } from './indicadores/citas-indicadores.component';
import { SolicitudCita, SolicitudesService, TEXTO_JORNADA } from '../../core/services/solicitudes.service';
import { VisitasService } from '../../core/services/visitas.service';
import { LugarElegido, LugarVisitaComponent } from './lugar-visita/lugar-visita.component';
import { VideollamadaComponent } from '../../core/components/videollamada/videollamada.component';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';

type TipoSigno = 'temperatura' | 'presion' | 'imc' | 'glucosa';

@Component({
  selector: 'app-citas',
  standalone: true,
  imports: [MontoDirective,
    CitasIndicadoresComponent,
    CommonModule,
    ReactiveFormsModule,
    FormsModule,
    BuscadorAntecedenteComponent,
    BuscadorPacienteComponent,
    PacienteRapidoFormComponent,
    MiniCalendarioMesComponent,
    CalendarioDiaComponent,
    CalendarioSemanaComponent,
    CitaDetallePopoverComponent,
    VideollamadaComponent,
    LugarVisitaComponent,
    EstadoEnlaceComponent,
  ],
  templateUrl: './citas.component.html',
  styleUrls: ['./citas.component.css', './cita-form-bento.css', './calendario-bento.css', './citas-lista-bento.css', './consulta-bento.css'],
})
export class CitasComponent implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly visitas = inject(VisitasService);
  private readonly solicitudesSrv = inject(SolicitudesService);
  private readonly router = inject(Router);
  private readonly documentosSrv = inject(DocumentosCompartidosService);
  private readonly destroyRef = inject(DestroyRef);

  citas = signal<Cita[]>([]);

  // Popup con la foto del paciente (300x300) al hacer clic en el icono
  // junto a su nombre en la tabla (Lista). "fixed" con posicion calculada
  // en JS (no un simple CSS :hover/absolute) porque la tabla vive dentro
  // de .table-wrap { overflow: auto }, que recortaria un popup
  // posicionado "absolute" -- mismo problema y misma solucion que el menu
  // de WhatsApp en pacientes.component.ts.
  pacienteFotoAbierta = signal<Cita | null>(null);
  pacienteFotoPos = signal<{ top: number; left: number } | null>(null);

  toggleFotoPaciente(c: Cita, event: MouseEvent): void {
    if (this.pacienteFotoAbierta()?.id === c.id) {
      this.pacienteFotoAbierta.set(null);
      return;
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // 300px de foto + 10px de padding a cada lado (ver .paciente-foto-popup-grande).
    const ladoPopup = 320;
    // Si no cabe hacia abajo (fila cerca del borde inferior de la pantalla),
    // se abre hacia arriba en su lugar -- igual que un tooltip/dropdown que
    // se "voltea" cuando no hay espacio.
    const espacioAbajo = window.innerHeight - rect.bottom;
    const top = espacioAbajo >= ladoPopup + 6 ? rect.bottom + 6 : Math.max(8, rect.top - ladoPopup - 6);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - ladoPopup - 8));
    this.pacienteFotoPos.set({ top, left });
    this.pacienteFotoAbierta.set(c);
  }

  cerrarFotoPaciente(): void {
    this.pacienteFotoAbierta.set(null);
  }

  pacientes = signal<Paciente[]>([]);
  // Mini-formulario de creacion rapida de paciente (ver
  // abrirPacienteRapido()), disparado desde app-buscador-paciente cuando
  // no encuentra a nadie entre los pacientes ya vinculados a esta clinica.
  pacienteRapidoAbierto = signal(false);
  nombreParaPacienteRapido = signal('');
  @ViewChild(BuscadorPacienteComponent) buscadorPaciente?: BuscadorPacienteComponent;
  @ViewChild(CalendarioDiaComponent) private calendarioDia?: CalendarioDiaComponent;
  doctores = signal<Doctor[]>([]);
  sucursales = signal<Sucursal[]>([]);
  especialidades = signal<Especialidad[]>([]);
  // Campanas donde ya tiene sentido agendar: aprobadas (pre-agendar antes
  // del dia del evento) o en_curso. El backend vuelve a validar esto al
  // guardar.
  campanasElegibles = signal<Campana[]>([]);
  // Doctores invitados (invitado o confirmado, no rechazado) de la
  // campana elegida en el formulario -- si hay una campana seleccionada,
  // solo ellos pueden agendarse; el backend vuelve a validar esto de
  // todas formas, este filtro es solo comodidad de UI.
  doctoresConfirmadosCampana = signal<CampanaDoctor[] | null>(null);
  panelAbierto = signal(false);
  tabCita = signal<'cita' | 'historial'>('cita');
  editando = signal<Cita | null>(null);
  logDeCitaDesc = computed(() => [...(this.editando()?.log ?? [])].reverse());
  errorGuardar = signal<string | null>(null);

  citaHistoria = signal<Cita | null>(null);
  historia = signal<HistoriaClinica | null>(null);
  cargandoHistoria = signal(false);
  tabHistoria = signal<'consulta' | 'signos' | 'antecedentes' | 'recetas' | 'laboratorios' | 'familiares'>('consulta');
  pacienteDeHistoria = signal<Paciente | null>(null);
  antecedenteSeleccionado = signal<PacienteAntecedente | null>(null);

  // ---------- Cita a distancia ----------
  // Por que no se pueden dar citas a distancia; '' cuando si se puede.
  motivoSinVideo = signal('Comprobando el servicio de video...');
  videollamada = signal<SalaVideollamada | null>(null);
  // Al abrir la consulta todavia hay videollamada: guardar no la finaliza
  // mientras no se elija otro estado.
  sinFinalizar = signal(false);

  puedeEntrarVideo(c: Cita): boolean {
    return !!c.video_vigente && c.doctor_id === this.miDoctorId();
  }

  entrarVideollamada(c: Cita): void {
    this.videollamada.set(this.srv.salaVideollamada(c.id));
  }

  // Se bloqueo por escribir mal la fecha de nacimiento.
  renovarEnlaceVideo(c: Cita): void {
    this.srv.renovarEnlaceVideo(c.id).subscribe({
      next: () => { this.toast.exito('Enlace nuevo listo. Envíaselo al paciente por WhatsApp.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo crear el enlace'),
    });
  }

  // Se finalizo o cancelo desde otro lado, o paso la hora: se cierra el video y
  // la consulta queda abierta, por si hay algo sin guardar.
  alTerminarVideo({ estado }: EstadoVideollamada): void {
    this.videollamada.set(null);
    const c = this.citaHistoria();
    if (c) {
      this.citaHistoria.set({ ...c, estado, video_vigente: false });
      if (estado !== c.estado) {
        this.sinFinalizar.set(false);
        this.historiaForm.patchValue({ estado: estado === 'cancelada' || estado === 'reagendar' ? estado : 'atendida' });
      }
    }
    this.toast.exito('La videollamada terminó.');
    this.cargar();
  }

  // Desde la lista o el calendario: la consulta abierta y el video encima.
  abrirConVideo(c: Cita): void {
    this.abrirHistoria(c);
    this.entrarVideollamada(c);
  }

  // ---------- Visita a domicilio ----------
  lugarVisita: LugarElegido = {};

  // Otro doctor no ve la direccion del paciente.
  puedeVerVisita(c: Cita): boolean {
    return !!c.visita_vigente && !!c.visita_fase && (this.auth.usuario()?.rol !== 'doctor' || c.doctor_id === this.miDoctorId());
  }

  abrirVisita(c: Cita): void {
    this.visitas.abierta.set({ citaId: c.id, paciente: c.paciente_nombre || '', propia: c.doctor_id === this.miDoctorId() });
  }

  textoVisita(c: Cita): string {
    if (c.visita_fase === 'en_camino') return 'El doctor va en camino';
    if (c.visita_fase === 'llego') return 'El doctor llegó';
    return c.visita_lugar === 'confirmado' ? 'Lugar confirmado' : c.visita_lugar ? 'Lugar sin confirmar' : 'Falta el lugar';
  }

  // Se bloqueo por escribir mal la fecha de nacimiento.
  renovarEnlaceVisita(c: Cita): void {
    this.visitas.renovarEnlace(c.id).subscribe({
      next: () => { this.toast.exito('Enlace nuevo listo. Envíaselo al paciente por WhatsApp.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo crear el enlace'),
    });
  }

  // La tarifa se llena sola con la del doctor para la modalidad elegida, hasta
  // que alguien la escribe a mano. Las campanas no la toman.
  precioTocado = false;
  sugerirPrecio(): void {
    if (this.precioTocado || this.editando()) return;
    const v = this.form.getRawValue();
    const d = this.doctores().find((x) => x.id === v.doctor_id);
    const p = v.campana_id || !d ? null : v.es_virtual ? d.precio_virtual : v.es_domicilio ? d.precio_domicilio : d.precio_presencial;
    this.form.patchValue({ precio: p ?? null }, { emitEvent: false });
  }

  // La tarifa del doctor para lo que esta marcado, para mostrarla junto al campo.
  tarifaDoctor(): number | null {
    const v = this.form.getRawValue();
    const d = this.doctores().find((x) => x.id === v.doctor_id);
    if (!d) return null;
    return (v.es_virtual ? d.precio_virtual : v.es_domicilio ? d.precio_domicilio : d.precio_presencial) ?? null;
  }

  // Una cita es presencial, a domicilio o a distancia: marcar una desmarca la otra.
  alMarcar(marcada: 'es_virtual' | 'es_domicilio'): void {
    if (!this.form.get(marcada)?.value) return;
    this.form.get(marcada === 'es_virtual' ? 'es_domicilio' : 'es_virtual')?.setValue(false);
    // El paciente necesita el enlace: para entrar, o para decir donde es.
    this.form.patchValue({ enviar_whatsapp: true });
  }

  // Se deshabilita el control: [attr.disabled] no sirve, el formulario lo pisa.
  private aplicarBloqueoModalidad(): void {
    const cita = this.editando();
    const fija = !!cita && cita.estado !== 'pendiente';
    const bloquear = (nombre: string, si: boolean) => {
      const control = this.form.get(nombre)!;
      if (si) control.disable({ emitEvent: false });
      else control.enable({ emitEvent: false });
    };
    bloquear('es_domicilio', fija);
    // Sin servicio de video no se puede marcar, pero si quitar.
    bloquear('es_virtual', fija || (!!this.motivoSinVideo() && !cita?.es_virtual));
  }

  // Salir de la consulta corta la llamada: se pregunta antes.
  async salirDeHistoria(): Promise<void> {
    if (this.videollamada() && !(await this.confirm.confirmar({
      titulo: '¿Salir de la consulta?',
      mensaje: 'La videollamada se cerrará.',
      aceptar: 'Salir',
    }))) return;
    this.cerrarHistoria();
  }

  // ---------- Alergias, tipo de sangre y medicacion desde la consulta ----------
  readonly tiposSangre = TIPOS_SANGRE;
  editandoFichaMedica = signal(false);
  guardandoFichaMedica = signal(false);
  fichaMedicaForm = this.fb.nonNullable.group({ alergias: [''], tipo_sangre: [''], medicacion_actual: [''] });

  // ---------- Agregar antecedente patologico desde la consulta ----------
  categoriasCatalogo = signal<CategoriaAntecedente[]>([]);
  antecedentesCatalogo = signal<AntecedentePatologico[]>([]);
  mostrarFormAntecedenteConsulta = signal(false);
  antecedenteConsultaForm = this.fb.group({
    antecedente_id: ['', Validators.required],
    fecha_inicio: [''],
    tratamiento: [''],
    observacion: [''],
  });

  // Excluye los que el paciente ya tiene registrados (unique(paciente_id,
  // antecedente_id) en el backend).
  catalogoAgrupadoConsulta = computed(() => {
    const yaRegistrados = new Set((this.pacienteDeHistoria()?.antecedentes ?? []).map((a) => a.antecedente_id));
    const disponibles = this.antecedentesCatalogo().filter((a) => a.activo && !yaRegistrados.has(a.id));
    const grupos = new Map<string, AntecedentePatologico[]>();
    for (const a of disponibles) {
      const nombreCategoria = a.categoria_nombre || 'Otros';
      if (!grupos.has(nombreCategoria)) grupos.set(nombreCategoria, []);
      grupos.get(nombreCategoria)!.push(a);
    }
    return [...grupos.entries()].map(([categoria, items]) => ({ categoria, items }));
  });

  // ---------- Catalogo de examenes de laboratorio (checklist en la orden) ----------
  categoriasExamenesLabCatalogo = signal<CategoriaExamenLaboratorio[]>([]);
  examenesLabCatalogo = signal<ExamenLaboratorioCatalogo[]>([]);
  catalogoAgrupadoExamenes = computed(() => {
    const activos = this.examenesLabCatalogo().filter((e) => e.activo);
    const grupos = new Map<string, ExamenLaboratorioCatalogo[]>();
    for (const e of activos) {
      const nombreCategoria = e.categoria_nombre || 'Otros';
      if (!grupos.has(nombreCategoria)) grupos.set(nombreCategoria, []);
      grupos.get(nombreCategoria)!.push(e);
    }
    return [...grupos.entries()].map(([categoria, items]) => ({ categoria, items }));
  });
  signosVitalesDeHistoria = signal<SignosVitales[]>([]);
  // El endpoint devuelve ascendente (para calcular tendencias en Pacientes);
  // aqui se muestra como lista, mas reciente primero.
  signosVitalesDeHistoriaDesc = computed(() => [...this.signosVitalesDeHistoria()].reverse());
  cargandoSignosHistoria = signal(false);
  // Ultimo registro (cronologicamente) que SI tenga peso -- puede no ser el
  // mas reciente si esa consulta no tomo signos vitales. Mismo patron que
  // tendenciaPeso() en Pacientes.
  ultimoPeso = computed<number | null>(() => {
    const lista = this.signosVitalesDeHistoria(); // asc por fecha
    for (let i = lista.length - 1; i >= 0; i--) {
      if (lista[i].peso != null) return lista[i].peso!;
    }
    return null;
  });

  pesoLibras(kg: number): number {
    return Math.round(kg * 2.20462 * 10) / 10;
  }
  recetasDeHistoria = signal<Receta[]>([]);
  cargandoRecetasHistoria = signal(false);
  laboratoriosDeHistoria = signal<OrdenLaboratorio[]>([]);
  cargandoLaboratoriosHistoria = signal(false);

  citaSignos = signal<Cita | null>(null);
  signosVitales = signal<SignosVitales | null>(null);
  cargandoSignos = signal(false);

  // Una cita puede tener varias recetas.
  citaReceta = signal<Cita | null>(null);
  recetas = signal<Receta[]>([]);
  cargandoRecetas = signal(false);
  recetaEditando = signal<Receta | null>(null); // null = formulario de receta nueva
  mostrarFormularioReceta = signal(false);

  // Una cita puede tener varias ordenes de laboratorio.
  citaLaboratorio = signal<Cita | null>(null);
  ordenesLaboratorio = signal<OrdenLaboratorio[]>([]);
  cargandoLaboratorio = signal(false);
  laboratorioEditando = signal<OrdenLaboratorio | null>(null); // null = formulario de orden nueva
  mostrarFormularioLaboratorio = signal(false);

  // Disponibilidad del doctor seleccionado para la fecha del formulario:
  // se recalcula al cambiar doctor_id o fecha, y clicar una franja libre
  // rellena hora_inicio/hora_fin (siguen siendo editables a mano tambien).
  disponibilidad = signal<Disponibilidad | null>(null);
  cargandoDisponibilidad = signal(false);
  // Franja/bloques del doctor en la sucursal elegida en el formulario --
  // "ocupados" es a nivel de doctor completo (ver disponibilidad(), no
  // depende de la sucursal), pero atiende/libres si dependen de cual sede.
  // Metodo normal (no computed): depende de un FormControl, no de una senal,
  // asi que se recalcula en cada deteccion de cambios (mismo patron que
  // sinDisponibilidad()/horarioSinCambios() mas abajo).
  disponibilidadSucursalActual() {
    const disp = this.disponibilidad();
    const sucursalId = this.form.get('sucursal_id')?.value;
    if (!disp || !sucursalId) return null;
    return disp.sucursales.find((s) => s.sucursal_id === sucursalId) ?? null;
  }

  // Mismo patron: metodo normal (no computed), depende de un FormControl.
  sucursalSeleccionada() {
    const sucursalId = this.form.get('sucursal_id')?.value;
    if (!sucursalId) return null;
    return this.sucursales().find((s) => s.id === sucursalId) ?? null;
  }

  filtroFecha = signal('');
  filtroPaciente = signal('');
  filtroDoctor = signal('');
  filtroSucursal = signal('');
  filtroCampana = signal('');
  filtroEstado = signal('');
  // Desde los graficos: el paciente exacto (el campo de texto busca por nombre) y los cumpleaños.
  filtroPacienteId = signal<string | null>(null);
  filtroCumple = signal<FiltroCumple>('');

  graficosVisibles = signal(localStorage.getItem('clinica_citas_graficos') !== 'ocultos');

  alternarGraficos(): void {
    const ver = !this.graficosVisibles();
    this.graficosVisibles.set(ver);
    // El filtro de cumpleaños solo se ve en su grafico.
    if (!ver) this.filtroCumple.set('');
    localStorage.setItem('clinica_citas_graficos', ver ? 'visibles' : 'ocultos');
  }

  buscarPaciente(texto: string): void {
    this.filtroPaciente.set(texto);
    this.filtroPacienteId.set(null);
  }

  elegirPacienteGrafico(p: PacienteElegido | null): void {
    this.filtroPaciente.set(p?.nombre ?? '');
    this.filtroPacienteId.set(p?.id ?? null);
  }

  // Selector rapido en el encabezado de la Lista: "Todas" (default, sin
  // acotar por fecha) o "Rango de fechas" (desde/hasta, ambos inclusive --
  // un solo dia se logra poniendo la misma fecha en los dos). Independiente
  // del filtro de texto de la columna Fecha (filtroFecha), que sigue
  // sirviendo para busquedas por substring.
  filtroFechaModo = signal<'todas' | 'seleccionada'>('todas');
  fechaListaDesde = signal(hoyISO());
  fechaListaHasta = signal(hoyISO());

  // Un usuario con rol 'doctor' solo puede ver SUS propias citas -- no es
  // un simple filtro de conveniencia que se pueda quitar, sino el alcance
  // real de lo que se le pide al backend (ver cargar()/cargarCalendario()),
  // asi que el campo "Doctor" queda fijo con su propio nombre y no cuenta
  // como "hay filtros" ni se toca al Limpiar. miDoctorId se resuelve una
  // sola vez via doctoresSrv.miPerfil() (ver ngOnInit).
  miDoctorId = signal<string | null>(null);
  // La cuenta de doctor no esta enlazada con su ficha: el servidor no le da citas.
  sinFicha = signal(false);
  filtroDoctorBloqueado = computed(() => this.auth.usuario()?.rol === 'doctor');

  hayFiltros = computed(() => !!(this.filtroFecha() || this.filtroPaciente() || (!this.filtroDoctorBloqueado() && this.filtroDoctor()) || this.filtroSucursal() || this.filtroCampana() || this.filtroEstado() || this.filtroCumple()));

  limpiarFiltros(): void {
    this.filtroFecha.set('');
    this.buscarPaciente('');
    this.filtroCumple.set('');
    if (!this.filtroDoctorBloqueado()) this.filtroDoctor.set('');
    this.filtroSucursal.set('');
    this.filtroCampana.set('');
    this.filtroEstado.set('');
  }

  // ---------- Vista Calendario (dia, por doctor) ----------
  vista = signal<'lista' | 'calendario'>('lista');
  // 'vencida' es un estado derivado (ver calendario.util.ts#estadoEfectivo),
  // no una opcion real de estado -- se incluye aca solo para poder
  // filtrar/mostrar en la leyenda del calendario, nunca para escribirla.
  readonly estadosCita: EstadoCitaMostrado[] = ['pendiente', 'vencida', 'confirmada', 'atendida', 'cancelada', 'no_asistio', 'reagendar'];
  iniciales = iniciales;
  colorEstadoCita = colorEstadoCita;
  estadoEfectivo = estadoEfectivo;

  fechaCalendario = signal(hoyISO());
  citasCalendario = signal<Cita[]>([]);
  cargandoCalendario = signal(false);
  // Sucursal es el unico filtro que se manda al backend (junto con la
  // fecha); doctor y estado se aplican en cliente sobre lo ya cargado del
  // dia (ver seccion 4/5 del plan) -- el calendario nunca deja de mostrar
  // "todos" solo porque se agrego un doctor nuevo despues.
  filtroCalSucursal = signal('');
  // Solo filtra que doctores se muestran como columna (client-side, igual
  // que filtroCalDoctorIds) -- no es un parametro de GET /citas, la
  // especialidad de una cita puntual puede diferir de con cual la agendaron.
  filtroCalEspecialidad = signal('');
  filtroCalDoctorIds = signal<Set<string>>(new Set());
  filtroCalEstados = signal<Set<EstadoCitaMostrado>>(new Set(this.estadosCita));

  citaPopover = signal<Cita | null>(null);
  origenPopover = signal<HTMLElement | null>(null);

  // Disponibilidad de cada doctor activo para la fecha mostrada -- una
  // llamada por doctor (igual que sugiere el plan para no necesitar un
  // endpoint batch nuevo), usada por CalendarioDiaComponent para sombrear
  // las horas en que no atiende y para bloquear el clic en una celda vacia
  // fuera de su horario.
  disponibilidadCalendarioPorDoctor = signal<Map<string, Disponibilidad>>(new Map());

  // Vista Calendario por Dia (columnas por doctor) o por Semana (Lun-Dom,
  // columnas por dia). La semana siempre es la que contiene fechaCalendario.
  modoCalendario = signal<'dia' | 'semana'>('dia');

  lunesSemana = computed(() => {
    const [anio, mes, dia] = this.fechaCalendario().split('-').map(Number);
    const f = new Date(anio, mes - 1, dia);
    const desdeLunes = (f.getDay() + 6) % 7;
    return fechaISO(new Date(anio, mes - 1, dia - desdeLunes));
  });

  domingoSemana = computed(() => {
    const [anio, mes, dia] = this.lunesSemana().split('-').map(Number);
    return fechaISO(new Date(anio, mes - 1, dia + 6));
  });

  fechaCalendarioLegible = computed(() => {
    if (this.modoCalendario() === 'semana') {
      const [a1, m1, d1] = this.lunesSemana().split('-').map(Number);
      const [a2, m2, d2] = this.domingoSemana().split('-').map(Number);
      const mes = (a: number, m: number) => new Date(a, m - 1, 1).toLocaleDateString('es', { month: 'long' });
      if (a1 === a2 && m1 === m2) return `${d1} – ${d2} de ${mes(a2, m2)} de ${a2}`;
      if (a1 === a2) return `${d1} de ${mes(a1, m1)} – ${d2} de ${mes(a2, m2)} de ${a2}`;
      return `${d1} de ${mes(a1, m1)} de ${a1} – ${d2} de ${mes(a2, m2)} de ${a2}`;
    }
    const [anio, mes, dia] = this.fechaCalendario().split('-').map(Number);
    const texto = new Date(anio, mes - 1, dia).toLocaleDateString('es', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  });

  doctoresActivos = computed(() => this.doctores().filter((d) => d.activo));

  // Conjunto vacio = "todos" (asi un doctor nuevo aparece sin tener que
  // tocar el filtro); ver toggleFiltroCalDoctor().
  doctoresVisiblesCalendario = computed(() => {
    // Un doctor solo ve su propia columna -- ni el resto de sus colegas
    // aparecen en el calendario (mismo alcance que ya aplica al dato via
    // cargarCalendario(), aca ademas se refleja en las columnas mostradas).
    if (this.filtroDoctorBloqueado()) {
      return this.doctoresActivos().filter((d) => d.id === this.miDoctorId());
    }
    const seleccionados = this.filtroCalDoctorIds();
    const especialidadId = this.filtroCalEspecialidad();
    let lista = seleccionados.size === 0 ? this.doctoresActivos() : this.doctoresActivos().filter((d) => seleccionados.has(d.id));
    if (especialidadId) lista = lista.filter((d) => d.especialidades.some((e) => e.especialidad_id === especialidadId));
    return lista;
  });

  citasCalendarioFiltradas = computed(() => {
    const doctorIds = this.filtroCalDoctorIds();
    const estados = this.filtroCalEstados();
    return this.citasCalendario().filter((c) => {
      if (doctorIds.size > 0 && !doctorIds.has(c.doctor_id)) return false;
      if (!estados.has(estadoEfectivo(c))) return false;
      return true;
    });
  });

  // Vista Semana: ademas de doctor/estado, respeta el filtro de
  // especialidad (en la vista Dia lo aplican las columnas de doctor).
  citasSemanaFiltradas = computed(() => {
    const visibles = new Set(this.doctoresVisiblesCalendario().map((d) => d.id));
    return this.citasCalendarioFiltradas().filter((c) => visibles.has(c.doctor_id));
  });

  // Conteo por estado de lo cargado en el rango (dia o semana), con el
  // filtro de doctor/especialidad aplicado pero NO el de estado -- asi se ve
  // cuantas hay de cada uno aunque este desmarcado.
  conteoEstadosCalendario = computed(() => {
    const visibles = new Set(this.doctoresVisiblesCalendario().map((d) => d.id));
    const conteo = new Map<EstadoCitaMostrado, number>();
    for (const c of this.citasCalendario()) {
      if (!visibles.has(c.doctor_id)) continue;
      const e = estadoEfectivo(c);
      conteo.set(e, (conteo.get(e) ?? 0) + 1);
    }
    return conteo;
  });

  kpisCalendario = computed(() => {
    const lista = this.modoCalendario() === 'semana' ? this.citasSemanaFiltradas() : this.citasCalendarioFiltradas();
    const cuenta = (e: EstadoCitaMostrado) => lista.filter((c) => estadoEfectivo(c) === e).length;
    return { total: lista.length, confirmadas: cuenta('confirmada'), pendientes: cuenta('pendiente'), atendidas: cuenta('atendida') };
  });

  // Dias con al menos una cita para marcar en el mini-calendario del
  // sidebar -- a diferencia de citasCalendarioFiltradas (que solo trae el
  // dia activo, cargado por cargarCalendario()), esto se calcula sobre
  // `citas` (todas las fechas, ya cargado por cargar() para la vista
  // Lista), aplicando los mismos filtros de doctor/estado/sucursal del
  // sidebar del calendario.
  diasConCitasCalendario = computed(() => {
    const doctorIds = this.filtroCalDoctorIds();
    const estados = this.filtroCalEstados();
    const sucursalId = this.filtroCalSucursal();
    const dias = new Set<string>();
    for (const c of this.citas()) {
      if (doctorIds.size > 0 && !doctorIds.has(c.doctor_id)) continue;
      if (!estados.has(estadoEfectivo(c))) continue;
      if (sucursalId && c.sucursal_id !== sucursalId) continue;
      dias.add(c.fecha.substring(0, 10));
    }
    return dias;
  });

  cambiarVista(v: 'lista' | 'calendario'): void {
    this.vista.set(v);
    if (v === 'calendario') this.cargarCalendario();
  }

  cargarCalendario(): void {
    this.cargandoCalendario.set(true);
    const semana = this.modoCalendario() === 'semana';
    const filtros: Record<string, string> = semana
      ? { desde: this.lunesSemana(), hasta: this.domingoSemana() }
      : { desde: this.fechaCalendario(), hasta: this.fechaCalendario() };
    if (this.filtroCalSucursal()) filtros['sucursal_id'] = this.filtroCalSucursal();
    if (this.miDoctorId()) filtros['doctor_id'] = this.miDoctorId()!;
    this.srv.listar(filtros).subscribe({
      next: (data) => { this.citasCalendario.set(data); this.cargandoCalendario.set(false); },
      error: () => this.cargandoCalendario.set(false),
    });
    // La disponibilidad por doctor solo la usa la vista Dia (sombrear horas
    // y bloquear celdas); en Semana serian 7 llamadas por doctor.
    if (!semana) this.cargarDisponibilidadCalendario();
    else this.cargarHorariosClinica();
  }

  horariosClinica = signal<BloqueClinica[] | null>(null);

  // El formulario tambien los usa (dias en que atiende el doctor elegido).
  private cargarHorariosClinica(): void {
    this.doctoresSrv.horariosDeLaClinica().subscribe({ next: (h) => this.horariosClinica.set(h), error: () => this.horariosClinica.set(null) });
  }

  // Dias de la semana en que el doctor del formulario atiende en la sucursal
  // elegida. null = sin restriccion: urgencia, campana, sin datos, o un doctor
  // que nunca configuro horario (puede recibir citas cualquier dia).
  private cacheDiasAtencion: { clave: string; dias: ReadonlySet<number> | null } = { clave: '', dias: null };
  diasAtencionForm(): ReadonlySet<number> | null {
    const v = this.form.getRawValue();
    const horarios = this.horariosClinica();
    if (!horarios || !v.doctor_id || v.es_urgencia || v.campana_id) return null;
    const clave = [v.doctor_id, v.sucursal_id, horarios.length].join('|');
    if (this.cacheDiasAtencion.clave !== clave) {
      const suyos = horarios.filter((h) => h.doctor_id === v.doctor_id);
      const dias = suyos.length ? new Set(suyos.filter((h) => h.sucursal_id === v.sucursal_id && h.dia_semana !== null).map((h) => h.dia_semana!)) : null;
      this.cacheDiasAtencion = { clave, dias };
    }
    return this.cacheDiasAtencion.dias;
  }

  // Horas en que atiende alguno de los doctores a la vista. null = sin restriccion:
  // no se pudo cargar, o alguno no tiene horario (puede recibir citas a cualquier hora).
  bloquesSemana = computed<BloqueSemana[] | null>(() => {
    const horarios = this.horariosClinica();
    const doctores = this.doctoresVisiblesCalendario();
    if (!horarios || doctores.some((d) => !horarios.some((h) => h.doctor_id === d.id))) return null;
    const ids = new Set(doctores.map((d) => d.id));
    const sucursal = this.filtroCalSucursal();
    return horarios
      .filter((h) => ids.has(h.doctor_id) && h.sucursal_id && (!sucursal || h.sucursal_id === sucursal))
      .map((h) => ({ dia: h.dia_semana!, inicio: minutosDesdeMedianoche(h.hora_inicio!), fin: minutosDesdeMedianoche(h.hora_fin!), sucursal_id: h.sucursal_id! }));
  });

  cambiarModoCalendario(modo: 'dia' | 'semana'): void {
    if (this.modoCalendario() === modo) return;
    this.modoCalendario.set(modo);
    this.cargarCalendario();
  }

  restablecerFiltrosCalendario(): void {
    this.filtroCalEspecialidad.set('');
    this.filtroCalDoctorIds.set(new Set());
    this.filtroCalEstados.set(new Set(this.estadosCita));
    if (this.filtroCalSucursal()) this.onFiltroCalSucursalChange('');
  }

  // Un llamado por doctor activo (no hay endpoint batch), en paralelo con
  // forkJoin -- aceptable para un dia con pocos doctores visibles (ver
  // "Fuera de alcance de esta v1" del plan). Si algun doctor individual
  // falla, se le deja sin restriccion en vez de romper todo el calendario.
  private cargarDisponibilidadCalendario(): void {
    const doctores = this.doctoresActivos();
    if (doctores.length === 0) { this.disponibilidadCalendarioPorDoctor.set(new Map()); return; }
    const fecha = this.fechaCalendario();
    forkJoin(
      doctores.map((d) =>
        this.doctoresSrv.disponibilidad(d.id, fecha).pipe(
          map((disp) => [d.id, disp] as const),
          catchError(() => of([d.id, null] as const))
        )
      )
    ).subscribe((resultados) => {
      const mapa = new Map<string, Disponibilidad>();
      for (const [doctorId, disp] of resultados) {
        if (disp) mapa.set(doctorId, disp);
      }
      this.disponibilidadCalendarioPorDoctor.set(mapa);
    });
  }

  irAHoy(): void {
    this.fechaCalendario.set(hoyISO());
    this.cargarCalendario();
    this.calendarioDia?.scrollAHoraActual();
  }

  // Arrastrando una cita en la vista Semana: dejarla sobre una flecha cambia de
  // semana (y sigue cambiando mientras siga ahi), para soltarla en otra.
  citaEnElAire = signal(false);
  private flechaTimer: ReturnType<typeof setTimeout> | null = null;

  alArrastrarEnSemana(activo: boolean): void {
    this.citaEnElAire.set(activo);
    if (!activo) this.flechaArrastrando(0);
  }

  flechaArrastrando(delta: number): void {
    if (this.flechaTimer) { clearTimeout(this.flechaTimer); this.flechaTimer = null; }
    if (!delta || !this.citaEnElAire()) return;
    const pasar = () => { this.irADia(delta); this.flechaTimer = setTimeout(pasar, 1000); };
    this.flechaTimer = setTimeout(pasar, 600);
  }

  irADia(delta: number): void {
    const [anio, mes, dia] = this.fechaCalendario().split('-').map(Number);
    const paso = this.modoCalendario() === 'semana' ? 7 : 1;
    this.fechaCalendario.set(fechaISO(new Date(anio, mes - 1, dia + delta * paso)));
    this.cargarCalendario();
  }

  seleccionarFechaCalendario(fecha: string): void {
    this.fechaCalendario.set(fecha);
    this.cargarCalendario();
  }

  onFiltroCalSucursalChange(sucursalId: string): void {
    this.filtroCalSucursal.set(sucursalId);
    this.cargarCalendario();
  }

  // Vacio representa "todos" -- si al desmarcar uno quedan todos los demas
  // marcados, se vuelve a vaciar el set (ver doctoresVisiblesCalendario).
  toggleFiltroCalDoctor(doctorId: string): void {
    const idsActivos = this.doctoresActivos().map((d) => d.id);
    const actuales = this.filtroCalDoctorIds().size === 0 ? new Set(idsActivos) : new Set(this.filtroCalDoctorIds());
    if (actuales.has(doctorId)) actuales.delete(doctorId); else actuales.add(doctorId);
    this.filtroCalDoctorIds.set(actuales.size === idsActivos.length ? new Set() : actuales);
  }

  toggleFiltroCalEstado(estado: EstadoCitaMostrado): void {
    const actuales = new Set(this.filtroCalEstados());
    if (actuales.has(estado)) actuales.delete(estado); else actuales.add(estado);
    this.filtroCalEstados.set(actuales);
  }

  imprimirCalendario(): void { window.print(); }

  abrirPopover(cita: Cita, origen: HTMLElement): void {
    this.citaPopover.set(cita);
    this.origenPopover.set(origen);
  }

  cerrarPopover(): void {
    this.citaPopover.set(null);
    this.origenPopover.set(null);
  }

  cambiarEstadoDesdePopover(estado: EstadoCita): void {
    const cita = this.citaPopover();
    if (!cita) return;
    this.srv.actualizar(cita.id, { estado }).subscribe({
      // cargar() (no cargarCalendario() directo) para que la vista Lista
      // tambien quede al dia -- ver el comentario en cargar().
      next: (actualizada) => { this.toast.exito('Estado de la cita actualizado.'); this.citaPopover.set(actualizada); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo actualizar el estado'),
    });
  }

  // Clic en una celda vacia del calendario: mismo formulario de "Nueva
  // cita" de siempre, solo que ya viene con doctor/fecha/horario
  // precargados (mismo patron que elegirFranja()).
  abrirNuevoDesdeCelda(c: CeldaVaciaClick): void {
    this.abrirNuevo();
    // Precarga tambien la especialidad del doctor (si tiene alguna) junto
    // con el resto -- sin esto quedaba en "Todas", y si el usuario la
    // elegia a mano despues, onCambioEspecialidad() borraba el doctor que
    // se acababa de precargar (obligando a volver a elegirlo). Al venir
    // en el mismo patchValue con emitEvent:false, no dispara ese efecto.
    const doctor = this.doctores().find((d) => d.id === c.doctorId);
    const especialidadId = doctor?.especialidades[0]?.especialidad_id ?? '';
    // emitEvent:false por el mismo motivo que en abrirNuevo(): evitar que
    // doctor_id y fecha disparen actualizarDisponibilidad() por separado,
    // uno con el otro campo todavia sin el valor nuevo.
    const sucursalId = this.sucursalDeCelda(c) || this.form.get('sucursal_id')!.value;
    this.form.patchValue({ sucursal_id: sucursalId, especialidad_id: especialidadId, doctor_id: c.doctorId, fecha: this.fechaCalendario(), hora_inicio: c.hora_inicio, hora_fin: c.hora_fin }, { emitEvent: false });
    this.actualizarDisponibilidad();
  }

  // Con el filtro en "Todas", la columna del doctor junta las horas libres
  // de todas sus sucursales: la cita tiene que abrirse en la que atiende a
  // esa hora. Con la primera de la lista, el formulario lo daba por no
  // disponible y lo quitaba. '' = sin horario que mirar (queda la de siempre).
  private sucursalDeCelda(c: CeldaVaciaClick): string {
    if (this.filtroCalSucursal()) return this.filtroCalSucursal();
    const sucursales = this.disponibilidadCalendarioPorDoctor().get(c.doctorId)?.sucursales ?? [];
    return sucursales.find((s) => s.libres.some((f) => f.hora_inicio <= c.hora_inicio && c.hora_inicio < f.hora_fin))?.sucursal_id ?? '';
  }

  // Clic en una celda vacia de la vista Semana: fecha y hora precargadas,
  // sin doctor (la celda no es de un doctor puntual, a diferencia de Dia).
  abrirNuevoDesdeSemana(c: CeldaSemanaClick): void {
    this.abrirNuevo();
    this.form.patchValue({ fecha: c.fecha, hora_inicio: c.hora_inicio, hora_fin: c.hora_fin }, { emitEvent: false });
    if (c.sucursal_id) this.form.patchValue({ sucursal_id: c.sucursal_id }, { emitEvent: false });
    this.actualizarDisponibilidad();
  }

  // Arrastrar y soltar una cita a otra hora dentro de su misma columna --
  // el backend ya valida choques de horario/paciente al actualizar, igual
  // que el formulario de edicion normal.
  moverCita({ cita, ...cambio }: { cita: Cita; fecha?: string; hora_inicio: string; hora_fin: string; doctor_id?: string; sucursal_id?: string }): void {
    // Con el estado, una «Por reagendar» vuelve sola a pendiente al darle otra hora.
    this.srv.actualizar(cita.id, { ...cambio, estado: cita.estado }).subscribe({
      // cargar() (no cargarCalendario() directo) para que la vista Lista
      // tambien quede al dia -- ver el comentario en cargar().
      next: (c) => { this.cargar(); this.avisarNuevaFecha(c, cambio.doctor_id ? `Cita pasada a ${c.doctor_nombre}` : 'Cita reprogramada'); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo reagendar la cita'),
    });
  }

  // La cita ya se movio y el correo ya salio (si tiene). WhatsApp solo se puede abrir
  // con un clic, asi que se ofrece aqui con el mensaje escrito.
  private async avisarNuevaFecha(c: Cita, titulo = 'Cita reprogramada'): Promise<void> {
    const porWhatsapp = puedeAvisarPorWhatsapp(c);
    const correo = c.aviso_correo === 'enviado' ? `Ya le enviamos la nueva fecha por correo a ${c.paciente_email}.`
      : c.aviso_correo === 'fallo' ? 'No se pudo enviar el correo con la nueva fecha.'
      : 'El paciente no tiene correo registrado.';
    if (!porWhatsapp) {
      if (c.aviso_correo === 'enviado') this.toast.exito(`${titulo}. ${correo}`);
      else this.toast.advertencia(`${titulo}. ${correo} Tampoco tiene WhatsApp: avísale tú de la nueva fecha.`);
      return;
    }
    if (await this.confirm.confirmar({
      titulo,
      mensaje: `${c.paciente_nombre}: ${this.fechaLarga(c.fecha, c.hora_inicio)}\n\n${correo}`,
      aceptar: 'Avisar por WhatsApp',
      cancelar: 'Cerrar',
    })) window.open(whatsappUrlUbicacionCita(c, this.auth.empresaActiva()?.empresa_nombre, true), '_blank');
  }

  private fechaLarga(fecha: string, hora: string): string {
    const [a, m, d] = fecha.substring(0, 10).split('-').map(Number);
    return `${new Date(a, m - 1, d).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}, ${formatoAmPm(hora)}`;
  }

  // Pasar una cita a otro doctor: recepcion y administracion, nunca un doctor.
  puedeCambiarDoctor(): boolean {
    return this.auth.puede('citas.editar') && this.auth.usuario()?.rol !== 'doctor';
  }

  // Vista Dia: en la misma columna se mueve sin preguntar (como siempre); en la
  // de otro doctor se confirma, con lo que cambia ademas de la hora.
  async moverEnDia(ev: { cita: Cita; hora_inicio: string; hora_fin: string; doctor_id?: string; sucursal_id?: string }): Promise<void> {
    if (!ev.doctor_id) return this.moverCita(ev);
    const nuevo = this.doctores().find((d) => d.id === ev.doctor_id);
    const avisos = this.avisosOtroDoctor(ev);
    if (await this.confirm.confirmar({
      titulo: `¿Pasar la cita de ${ev.cita.paciente_nombre} a otro doctor?`,
      mensaje: `Antes: ${ev.cita.doctor_nombre} · ${formatoAmPm(ev.cita.hora_inicio)}\nAhora: ${nuevo?.nombre || 'Otro doctor'} · ${formatoAmPm(ev.hora_inicio)}${avisos.length ? '\n\n' + avisos.join('\n') : ''}\n\nAl paciente se le avisa del cambio.`,
      aceptar: 'Pasar cita',
    })) this.moverCita(ev);
  }

  // Lo que cambia ademas del doctor: la especialidad (si el nuevo no la tiene) y la sucursal.
  private avisosOtroDoctor(ev: { cita: Cita; doctor_id?: string; sucursal_id?: string }): string[] {
    const nuevo = this.doctores().find((d) => d.id === ev.doctor_id);
    const avisos: string[] = [];
    if (ev.cita.especialidad_id && nuevo?.especialidades && !nuevo.especialidades.some((e) => e.especialidad_id === ev.cita.especialidad_id)) {
      avisos.push(`${nuevo.nombre} no tiene ${ev.cita.especialidad_nombre || 'la especialidad de la cita'}: la cita quedará sin especialidad.`);
    }
    if (ev.sucursal_id) {
      const suc = this.sucursales().find((s) => s.id === ev.sucursal_id)?.nombre || 'otra sucursal';
      avisos.push(`A esa hora ${nuevo?.nombre || 'ese doctor'} atiende en ${suc}: la cita pasa a esa sucursal.`);
    }
    return avisos;
  }

  // Desde la vista Semana puede cambiar de dia: se confirma antes, porque el paciente
  // cuenta con la fecha anterior.
  async moverCitaDeDia(ev: CitaMovida): Promise<void> {
    const nuevo = ev.doctor_id ? this.doctores().find((d) => d.id === ev.doctor_id) : null;
    const avisos = ev.doctor_id ? this.avisosOtroDoctor(ev) : [];
    if (await this.confirm.confirmar({
      titulo: ev.doctor_id ? `¿Pasar la cita de ${ev.cita.paciente_nombre} a otro doctor?` : `¿Mover la cita de ${ev.cita.paciente_nombre}?`,
      mensaje: ev.doctor_id
        ? `Antes: ${ev.cita.doctor_nombre} · ${this.fechaLarga(ev.cita.fecha, ev.cita.hora_inicio)}\nAhora: ${nuevo?.nombre || 'Otro doctor'} · ${this.fechaLarga(ev.fecha, ev.hora_inicio)}${avisos.length ? '\n\n' + avisos.join('\n') : ''}\n\nAl paciente se le avisa del cambio.`
        : `Antes: ${this.fechaLarga(ev.cita.fecha, ev.cita.hora_inicio)}\nAhora: ${this.fechaLarga(ev.fecha, ev.hora_inicio)}\n\nAl paciente se le avisa de la nueva fecha.`,
      aceptar: ev.doctor_id ? 'Pasar cita' : 'Mover cita',
    })) this.moverCita(ev);
  }

  // Las acciones del popover reutilizan tal cual los metodos que ya usa la
  // tabla -- solo hay que cerrar el popover primero.
  editarDesdePopover(c: Cita): void { this.cerrarPopover(); this.abrirEditar(c); }
  eliminarDesdePopover(c: Cita): void { this.cerrarPopover(); this.eliminar(c); }
  abrirHistoriaDesdePopover(c: Cita): void { this.cerrarPopover(); this.abrirHistoria(c); }
  abrirSignosDesdePopover(c: Cita): void { this.cerrarPopover(); this.abrirSignos(c); }
  abrirRecetasDesdePopover(c: Cita): void { this.cerrarPopover(); this.abrirRecetas(c); }
  abrirLaboratorioDesdePopover(c: Cita): void { this.cerrarPopover(); this.abrirLaboratorio(c); }

  citasFiltradas = computed(() => this.filtrarLista());
  citasGraficoEstado = computed(() => this.filtrarLista('estado'));
  citasGraficoPacientes = computed(() => this.filtrarLista('paciente'));
  citasGraficoCumple = computed(() => this.filtrarLista('cumple'));

  // sin: el grafico que las pide, para no aplicarle su propio filtro.
  private filtrarLista(sin?: 'estado' | 'paciente' | 'cumple'): Cita[] {
    const fecha = this.filtroFecha(); // aaaa-mm-dd
    // La tarjeta de cumpleaños tambien elige pacientes.
    const conPaciente = sin !== 'paciente' && sin !== 'cumple';
    const paciente = conPaciente ? this.filtroPaciente().trim().toLowerCase() : '';
    const pacienteId = conPaciente ? this.filtroPacienteId() : null;
    const cumple = sin === 'cumple' ? '' : this.filtroCumple();
    const doctor = this.filtroDoctor();
    const sucursal = this.filtroSucursal();
    const campana = this.filtroCampana();
    const estado = sin === 'estado' ? '' : this.filtroEstado();
    const modoFecha = this.filtroFechaModo();
    const desde = this.fechaListaDesde();
    const hasta = this.fechaListaHasta();

    return this.citas().filter((c) => {
      if (modoFecha === 'seleccionada') {
        const fechaCita = c.fecha.substring(0, 10);
        if (fechaCita < desde || fechaCita > hasta) return false;
      }
      if (fecha && c.fecha.substring(0, 10) !== fecha) return false;
      if (pacienteId ? c.paciente_id !== pacienteId : paciente && !(c.paciente_nombre ?? '').toLowerCase().includes(paciente)) return false;
      if (doctor && c.doctor_nombre !== doctor) return false;
      if (sucursal && c.sucursal_nombre !== sucursal) return false;
      if (campana && (c.campana_nombre || 'Normal') !== campana) return false;
      if (estado && estadoEfectivo(c) !== estado) return false;
      if (cumple && !cumpleEn(c, cumple)) return false;
      return true;
    });
  }

  kpisLista = computed(() => {
    const lista = this.citasFiltradas();
    const cuenta = (e: EstadoCitaMostrado) => lista.filter((c) => estadoEfectivo(c) === e).length;
    return { total: lista.length, atendidas: cuenta('atendida'), vencidas: cuenta('vencida'), reagendar: cuenta('reagendar') };
  });

  // Opciones de los filtros: salen de las citas cargadas (asi incluyen a un
  // doctor ya inactivo) mas el valor activo, que puede venir de un enlace.
  opcionesLista = computed(() => {
    const unicos = (valores: (string | null | undefined)[]) =>
      [...new Set(valores.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
    const citas = this.citas();
    return {
      doctores: unicos([...citas.map((c) => c.doctor_nombre), this.filtroDoctor()]),
      sucursales: unicos([...citas.map((c) => c.sucursal_nombre), this.filtroSucursal()]),
      campanas: unicos(citas.map((c) => c.campana_nombre)),
    };
  });

  etiquetaEstado(estado: EstadoCitaMostrado): string {
    return estado === 'no_asistio' ? 'no asistió' : estado;
  }

  // ---------- Menu "Más acciones" de cada fila ----------
  menuCita = signal<{ id: string; left: number; top: number | null; bottom: number | null } | null>(null);

  // "fixed" segun el boton: dentro de la tabla con scroll quedaria cortado.
  toggleMenuCita(c: Cita, boton: HTMLElement): void {
    if (this.menuCita()?.id === c.id) { this.cerrarMenuCita(); return; }
    const rect = boton.getBoundingClientRect();
    const ancho = 280;
    const cabeAbajo = window.innerHeight - rect.bottom - 14 >= 190;
    this.menuCita.set({
      id: c.id,
      left: Math.max(8, rect.right - ancho),
      top: cabeAbajo ? rect.bottom + 6 : null,
      bottom: cabeAbajo ? null : window.innerHeight - rect.top + 6,
    });
  }

  @HostListener('document:keydown.escape')
  cerrarMenuCita(): void {
    this.menuCita.set(null);
  }

  form = this.fb.group({
    paciente_id: ['', Validators.required],
    especialidad_id: [''],
    doctor_id: ['', Validators.required],
    sucursal_id: ['', Validators.required],
    campana_id: [''],
    es_domicilio: [false],
    es_urgencia: [false],
    es_virtual: [false],
    // Tarifa que se le confirma al paciente: sale de la del doctor (ver sugerirPrecio()).
    precio: [null as number | null, Validators.min(0)],
    // Solo controla si al guardar se abre el chat de WhatsApp con el
    // mensaje de confirmacion -- no es un campo de la cita en si, se
    // saca del payload antes de enviarlo al backend (ver guardar()).
    enviar_whatsapp: [false],
    fecha: [hoyISO(), Validators.required],
    hora_inicio: ['', Validators.required],
    hora_fin: ['', Validators.required],
    motivo: [''],
    observaciones: [''],
    estado: ['pendiente' as EstadoCita],
  });

  historiaForm = this.fb.group({
    motivo_consulta: [''],
    diagnostico: [''],
    tratamiento: [''],
    notas: [''],
    estado: ['atendida' as EstadoCita],
  });

  signosForm = this.fb.group({
    temperatura: [null as number | null],
    peso: [null as number | null],
    talla: [null as number | null],
    presion_sistolica: [null as number | null],
    presion_diastolica: [null as number | null],
    glucosa: [null as number | null],
    glucosa_glicosilada: [null as number | null],
  });

  recetaForm = this.fb.group({
    indicaciones_generales: [''],
    medicamentos: this.fb.array([this.crearMedicamentoGroup()]),
  });

  laboratorioForm = this.fb.group({
    estado: ['pendiente' as EstadoLaboratorio],
    observaciones: [''],
    examenes: this.fb.array([this.crearExamenGroup()]),
  });

  constructor(
    private fb: FormBuilder,
    private srv: CitasService,
    private pacientesSrv: PacientesService,
    private doctoresSrv: DoctoresService,
    private sucursalesSrv: SucursalesService,
    private campanasSrv: CampanasService,
    private especialidadesSrv: EspecialidadesService,
    private categoriasAntecedentesSrv: CategoriasAntecedentesService,
    private antecedentesPatologicosSrv: AntecedentesPatologicosService,
    private pacienteAntecedentesSrv: PacienteAntecedentesService,
    private categoriasExamenesLabSrv: CategoriasExamenesLaboratorioService,
    private examenesLabCatalogoSrv: ExamenesLaboratorioCatalogoService,
    private route: ActivatedRoute,
    public auth: AuthService
  ) {}

  ngOnInit(): void {
    if (this.auth.usuario()?.rol === 'doctor') {
      // Resuelve el doctor_id propio ANTES del primer cargar(): asi la
      // primera consulta que sale ya viaja acotada a "mis citas", sin un
      // parpadeo donde se ven citas de otros doctores.
      this.doctoresSrv.miPerfil().subscribe({
        next: (p) => {
          this.miDoctorId.set(p.doctor.id);
          this.filtroDoctor.set(p.doctor.nombre);
          this.cargar();
        },
        error: (err) => { this.sinFicha.set(err?.status === 404); this.cargar(); },
      });
    } else {
      this.cargar();
    }
    this.pacientesSrv.listar().subscribe((data) => this.pacientes.set(data));
    this.doctoresSrv.listar().subscribe((data) => this.doctores.set(data));
    this.categoriasAntecedentesSrv.listar().subscribe((data) => this.categoriasCatalogo.set(data));
    this.antecedentesPatologicosSrv.listar().subscribe((data) => this.antecedentesCatalogo.set(data));
    this.categoriasExamenesLabSrv.listar().subscribe((data) => this.categoriasExamenesLabCatalogo.set(data));
    this.examenesLabCatalogoSrv.listar().subscribe((data) => this.examenesLabCatalogo.set(data));
    this.sucursalesSrv.listar().subscribe((data) => this.sucursales.set(data.filter((s) => s.activo)));
    this.especialidadesSrv.listar().subscribe((data) => this.especialidades.set(data.filter((e) => e.activo)));
    if (this.auth.puede('campanas.ver')) this.campanasSrv.listar().subscribe((data) => {
      this.campanasElegibles.set(data.filter((c) => c.estado === 'aprobada' || c.estado === 'en_curso'));
    });

    if (this.auth.puede('citas.crear') || this.auth.puede('citas.editar')) {
      this.srv.videollamadaDisponible().subscribe({
        next: (r) => { this.motivoSinVideo.set(r.motivo ?? ''); this.aplicarBloqueoModalidad(); },
        error: () => this.motivoSinVideo.set('No se pudo comprobar el servicio de video.'),
      });
    }

    this.visitas.cambios.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.cargar());

    this.form.get('doctor_id')!.valueChanges.subscribe(() => this.actualizarDisponibilidad());
    this.form.get('fecha')!.valueChanges.subscribe(() => this.actualizarDisponibilidad());
    this.form.get('sucursal_id')!.valueChanges.subscribe(() => this.quitarDoctorSinHorario());
    this.form.get('campana_id')!.valueChanges.subscribe((campanaId) => this.onCambioCampana(campanaId));
    this.form.get('especialidad_id')!.valueChanges.subscribe(() => this.onCambioEspecialidad());
    for (const c of ['doctor_id', 'es_virtual', 'es_domicilio', 'campana_id']) this.form.get(c)!.valueChanges.subscribe(() => this.sugerirPrecio());

    // Llegar aqui desde otra pantalla (ej. "Agenda del dia" o "Laboratorios
    // pendientes" del tablero) puede traer ?fecha=dd/mm/aaaa&paciente=...
    // &doctor=...&sucursal=... para acotar la lista a esa cita puntual, o
    // respetar el filtro de sucursal que tenia activo el tablero.
    // Se escucha (no solo se lee al entrar) porque una notificacion puede
    // apuntar a otra cita con esta pantalla ya abierta.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => this.aplicarFiltrosDeEnlace(params));
  }

  // ---------- Solicitud de la pagina publica ----------
  // La que se esta aceptando: su ficha ya existe y falta darle la cita.
  solicitud = signal<SolicitudCita | null>(null);
  readonly textoJornada = TEXTO_JORNADA;
  readonly fechaCorta = formatoFechaCorta;

  // El formulario necesita las listas para llenarse, y esto puede correr antes
  // de que lleguen las de ngOnInit.
  private abrirSolicitud(id: string): void {
    forkJoin({
      solicitud: this.solicitudesSrv.obtener(id),
      pacientes: this.pacientesSrv.listar(),
      doctores: this.doctoresSrv.listar(),
      sucursales: this.sucursalesSrv.listar(),
      video: this.srv.videollamadaDisponible(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ solicitud: s, pacientes, doctores, sucursales, video }) => {
        if (s.estado !== 'pendiente' || !s.paciente_id) {
          this.soltarSolicitud();
          this.toast.advertencia('Esa solicitud ya fue atendida.');
          return;
        }
        this.pacientes.set(pacientes);
        this.doctores.set(doctores);
        this.sucursales.set(sucursales.filter((x) => x.activo));
        this.motivoSinVideo.set(video.motivo ?? '');
        this.abrirNuevo();
        this.solicitud.set(s);
        const hoy = hoyISO();
        this.form.patchValue({
          paciente_id: s.paciente_id,
          fecha: s.fecha_preferida < hoy ? hoy : s.fecha_preferida,
          motivo: s.motivo,
          es_virtual: s.modalidad !== 'domicilio',
          es_domicilio: s.modalidad === 'domicilio',
          enviar_whatsapp: true,
        }, { emitEvent: false });
        this.sugerirPrecio();
        if (!this.filtroDoctorBloqueado()) this.form.patchValue({ especialidad_id: s.especialidad_id ?? '' }, { emitEvent: false });
        this.actualizarDisponibilidad();
      },
      error: (err) => { this.soltarSolicitud(); this.toast.errorHttp(err, 'No se pudo abrir la solicitud'); },
    });
  }

  // Sin el parametro, recargar la pagina no la vuelve a abrir.
  private soltarSolicitud(): void {
    this.solicitud.set(null);
    if (this.route.snapshot.queryParamMap.has('solicitud')) this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  private aplicarFiltrosDeEnlace(params: ParamMap): void {
    if (!params.keys.length) return;
    if (params.get('solicitud')) return this.abrirSolicitud(params.get('solicitud')!);
    this.limpiarFiltros();
    this.vista.set('lista');
    // El enlace trae dd/mm/aaaa; el campo de fecha usa aaaa-mm-dd.
    if (params.get('fecha')) this.filtroFecha.set(params.get('fecha')!.split('/').reverse().join('-'));
    this.filtroFechaModo.set('todas');
    if (params.get('paciente')) this.buscarPaciente(params.get('paciente')!);
    if (params.get('doctor') && !this.filtroDoctorBloqueado()) this.filtroDoctor.set(params.get('doctor')!);
    if (params.get('sucursal')) this.filtroSucursal.set(params.get('sucursal')!);
    if (params.get('estado')) this.filtroEstado.set(params.get('estado')!);
  }

  // Disponibilidad de TODOS los doctores activos para la fecha del
  // formulario -- solo para poner en gris las tarjetas de doctor que ese dia
  // no tienen horario libre en la sucursal elegida. Se pide una vez por
  // fecha (en paralelo, igual que la vista Dia del calendario); cerrar el
  // panel invalida la cache para no mostrar franjas ya tomadas.
  disponibilidadDoctoresForm = signal<Map<string, Disponibilidad>>(new Map());
  private fechaDisponibilidadDoctoresForm: string | null = null;
  verificandoDoctores = signal(false);

  private cargarDisponibilidadDoctoresForm(fecha: string): void {
    if (fecha === this.fechaDisponibilidadDoctoresForm) return;
    this.fechaDisponibilidadDoctoresForm = fecha;
    this.disponibilidadDoctoresForm.set(new Map());
    const doctores = this.doctoresActivos();
    this.verificandoDoctores.set(doctores.length > 0);
    if (doctores.length === 0) return;
    forkJoin(
      doctores.map((d) =>
        this.doctoresSrv.disponibilidad(d.id, fecha).pipe(
          map((disp) => [d.id, disp] as const),
          catchError(() => of([d.id, null] as const))
        )
      )
    ).subscribe((resultados) => {
      if (this.fechaDisponibilidadDoctoresForm !== fecha) return; // respuesta vieja
      const mapa = new Map<string, Disponibilidad>();
      for (const [doctorId, disp] of resultados) if (disp) mapa.set(doctorId, disp);
      this.disponibilidadDoctoresForm.set(mapa);
      this.verificandoDoctores.set(false);
      this.quitarDoctorSinHorario();
    });
  }

  fechaFormulario(): string {
    return this.form.get('fecha')?.value || hoyISO();
  }

  // Clic en un dia del calendario del formulario: valueChanges de 'fecha'
  // vuelve a pedir la disponibilidad de todos los doctores.
  elegirFecha(fecha: string): void {
    const ctrl = this.form.get('fecha')!;
    if (ctrl.disabled || ctrl.value === fecha) return;
    this.avisoDoctor.set(null);
    ctrl.setValue(fecha);
    ctrl.markAsDirty();
  }

  // Linea bajo el calendario: cuantos medicos se pueden elegir ese dia en la
  // sucursal (con los filtros actuales), con la misma regla que las tarjetas.
  estadoMedicosDia(): { texto: string; tono: '' | 'ok' | 'mal' } {
    const campana = this.campanaSeleccionada();
    if (this.form.get('campana_id')?.value) return { texto: campana ? `Fecha fijada por la campaña "${campana.nombre}".` : 'Fecha fijada por la campaña.', tono: '' };
    if (this.form.get('es_urgencia')?.value) return { texto: 'Urgencia: se puede elegir cualquier médico.', tono: '' };
    if (this.verificandoDoctores()) return { texto: 'Verificando disponibilidad de los médicos...', tono: '' };
    const disp = this.disponibilidadDoctoresForm();
    const propio = this.filtroDoctorBloqueado() ? this.doctorSeleccionado() : null;
    const lista = propio ? [propio] : this.doctoresParaCita();
    if (lista.length === 0) return { texto: 'No hay médicos para los filtros elegidos.', tono: '' };
    if (lista.some((d) => d.activo && !disp.has(d.id))) return { texto: 'No se pudo verificar la disponibilidad de todos los médicos.', tono: 'mal' };
    if (propio) {
      const motivo = this.motivoDoctorSinHorario(propio);
      return motivo ? { texto: motivo, tono: 'mal' } : { texto: 'Disponible este día', tono: 'ok' };
    }
    const libres = lista.filter((d) => !this.motivoDoctorSinHorario(d)).length;
    if (libres === 0) return { texto: 'Ningún médico disponible este día. Prueba otra fecha o sucursal.', tono: 'mal' };
    return { texto: `${libres} de ${lista.length} ${lista.length === 1 ? 'médico disponible' : 'médicos disponibles'} este día`, tono: 'ok' };
  }

  // Motivo por el que el doctor no tiene horario disponible ese dia en la
  // sucursal elegida, o null si si tiene (o si todavia no se sabe). Misma
  // regla que sinDisponibilidad(): campana y urgencia ignoran el horario,
  // y un doctor que nunca configuro horario en ningun lado sigue libre.
  motivoDoctorSinHorario(d: Doctor): string | null {
    if (this.form.get('campana_id')?.value || this.form.get('es_urgencia')?.value) return null;
    // Editando sin mover el horario: la propia cita ocupa su franja, pero
    // se puede guardar igual (ver horarioSinCambios()).
    if (this.horarioSinCambios(d.id)) return null;
    const disp = this.disponibilidadDoctoresForm().get(d.id);
    if (!disp) return null;
    if (!disp.tiene_horario_configurado) return disp.tiene_horario_en_otra_clinica ? 'Horario solo en otra clínica' : null;
    const sucursalId = this.form.get('sucursal_id')?.value;
    const sd = disp.sucursales.find((x) => x.sucursal_id === sucursalId);
    if (!sd || !sd.atiende) {
      const otras = disp.sucursales.filter((x) => x.libres.length > 0).map((x) => x.sucursal_nombre);
      return otras.length ? `Este día atiende en ${otras.join(', ')}` : 'No atiende este día aquí';
    }
    if (sd.libres.length === 0) return 'Sin horarios libres';
    return null;
  }

  actualizarDisponibilidad(): void {
    const doctorId = this.form.get('doctor_id')?.value;
    const fecha = this.form.get('fecha')?.value;
    if (fecha) this.cargarDisponibilidadDoctoresForm(fecha);
    if (!doctorId || !fecha) { this.disponibilidad.set(null); this.cargandoDisponibilidad.set(false); return; }
    this.cargandoDisponibilidad.set(true);
    // Al pasar rapido de un dia a otro puede llegar tarde la respuesta del
    // dia anterior: se descarta.
    const vigente = () => this.form.get('doctor_id')?.value === doctorId && this.form.get('fecha')?.value === fecha;
    this.doctoresSrv.disponibilidad(doctorId, fecha).subscribe({
      next: (data) => { if (vigente()) { this.disponibilidad.set(data); this.cargandoDisponibilidad.set(false); } },
      error: () => { if (vigente()) { this.disponibilidad.set(null); this.cargandoDisponibilidad.set(false); } },
    });
  }

  // Cuando el usuario elige/quita una campana a proposito, el doctor
  // seleccionado se limpia siempre. No es solo prolijidad: al cambiar la
  // lista de opciones del <select> de Doctor, el navegador puede quedarse
  // mostrando visualmente la primera opcion disponible aunque Angular
  // nunca haya registrado ese cambio -- el formulario queda con
  // doctor_id desactualizado (invalido) sin que se note, y ni el boton
  // Guardar ni la disponibilidad reaccionan hasta que el usuario hace
  // clic de verdad en algun campo. Limpiar el control fuerza una eleccion
  // real y evita ese "fantasma".
  onCambioCampana(campanaId: string | null): void {
    this.form.patchValue({ doctor_id: '' });
    this.cargarDoctoresCampana(campanaId);
    this.actualizarBloqueoFecha(campanaId);
  }

  // La fecha de una cita de campana la define la campana, no el usuario --
  // se fija (a fecha_inicio, por si la campana dura varios dias) y se
  // bloquea el campo. Al volver a "Ninguna", se libera y vuelve a hoy.
  private actualizarBloqueoFecha(campanaId: string | null): void {
    const fechaCtrl = this.form.get('fecha')!;
    if (!campanaId) {
      fechaCtrl.enable({ emitEvent: false });
      return;
    }
    const campana = this.campanasElegibles().find((c) => c.id === campanaId);
    if (campana) {
      fechaCtrl.setValue(campana.fecha_inicio.substring(0, 10), { emitEvent: false });
    }
    fechaCtrl.disable({ emitEvent: false });
  }

  campanaSeleccionada(): Campana | null {
    const id = this.form.get('campana_id')?.value;
    return id ? this.campanasElegibles().find((c) => c.id === id) ?? null : null;
  }

  // Solo carga la lista de doctores invitados (incluye "invitado" y
  // "confirmado", excluye "rechazado"), sin tocar el doctor ya elegido --
  // para usar desde abrirNuevo()/abrirEditar(), donde el doctor_id que se
  // acaba de fijar (o que viene de una cita existente) debe conservarse.
  private cargarDoctoresCampana(campanaId: string | null): void {
    if (!campanaId) { this.doctoresConfirmadosCampana.set(null); return; }
    this.campanasSrv.listarDoctores(campanaId).subscribe({
      next: (data) => this.doctoresConfirmadosCampana.set(data.filter((d) => d.estado !== 'rechazado')),
      error: () => this.doctoresConfirmadosCampana.set([]),
    });
  }

  // Si hay una campana elegida, solo sus doctores invitados aparecen como
  // opcion -- el backend vuelve a exigir esto al guardar, esto es solo UI.
  // Ademas, si se eligio una especialidad puntual (no "Todas"), se acota a
  // los doctores que la tengan -- especialidad_id es solo un filtro de UI,
  // no se valida en el backend (ver migracion 019_doctor_especialidades.sql).
  doctoresParaCita(): Doctor[] {
    const confirmados = this.doctoresConfirmadosCampana();
    let lista = confirmados
      ? this.doctores().filter((d) => new Set(confirmados.map((c) => c.doctor_id)).has(d.id))
      : this.doctores();

    const especialidadId = this.form.get('especialidad_id')?.value;
    if (especialidadId) {
      lista = lista.filter((d) => d.especialidades.some((e) => e.especialidad_id === especialidadId));
    }
    return lista;
  }

  // Cambiar la especialidad a proposito limpia el doctor elegido, mismo
  // motivo que onCambioCampana: el <select> de Doctor cambia sus opciones y
  // el navegador puede quedarse mostrando una opcion que Angular nunca
  // registro como seleccionada.
  onCambioEspecialidad(): void {
    this.form.patchValue({ doctor_id: '' });
  }

  // ---------- Formulario "bento" de Nueva/Editar cita ----------
  // Tarjetas de doctor en vez de <select>: el clic hace lo mismo que elegir
  // una opcion del select (patchValue dispara actualizarDisponibilidad()).
  // Si el control esta deshabilitado (portal del doctor) no se toca.
  elegirDoctor(d: Doctor): void {
    const ctrl = this.form.get('doctor_id');
    if (!ctrl || ctrl.disabled || this.motivoDoctorSinHorario(d)) return;
    this.avisoDoctor.set(null);
    ctrl.setValue(d.id);
  }

  // Aviso bajo las tarjetas cuando se quita el doctor ya elegido.
  avisoDoctor = signal<string | null>(null);

  // El doctor elegido puede quedarse sin horario despues: al cambiar la
  // fecha o la sucursal, al desmarcar la urgencia, o si se eligio antes de
  // que llegara su disponibilidad. Se quita y se dice por que. Al doctor en
  // su propio portal no se le quita (no podria volver a elegirse).
  private quitarDoctorSinHorario(): void {
    const ctrl = this.form.get('doctor_id')!;
    const d = this.doctorSeleccionado();
    const motivo = d && ctrl.enabled ? this.motivoDoctorSinHorario(d) : null;
    if (!motivo) return;
    ctrl.setValue('');
    this.avisoDoctor.set(`Se quitó a ${d!.nombre}: ${motivo.charAt(0).toLowerCase()}${motivo.slice(1)}.`);
  }

  hayDoctoresSinHorario(): boolean {
    return this.doctoresParaCita().some((d) => this.motivoDoctorSinHorario(d));
  }

  doctorSeleccionado(): Doctor | null {
    const id = this.form.get('doctor_id')?.value;
    return id ? this.doctores().find((d) => d.id === id) ?? null : null;
  }

  pacienteSeleccionado(): Paciente | null {
    const id = this.form.get('paciente_id')?.value;
    return id ? this.pacientes().find((p) => p.id === id) ?? null : null;
  }

  // Los 3 pacientes con mas citas en lo ya cargado (sin pedir nada extra al
  // backend) -- atajo para recepcion, igual se puede buscar cualquier otro.
  pacientesFrecuentes = computed<Paciente[]>(() => {
    const conteo = new Map<string, number>();
    for (const c of this.citas()) {
      if (c.paciente_id) conteo.set(c.paciente_id, (conteo.get(c.paciente_id) ?? 0) + 1);
    }
    const porId = new Map(this.pacientes().map((p) => [p.id, p]));
    return [...conteo.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => porId.get(id))
      .filter((p): p is Paciente => !!p)
      .slice(0, 3);
  });

  // fijarSeleccion() en vez de patchValue(): el buscador es un
  // ControlValueAccessor y necesita tambien el texto a mostrar.
  elegirPacienteFrecuente(p: Paciente): void {
    this.buscadorPaciente?.fijarSeleccion(p.id, p.nombre);
  }

  fechaResumen(): string {
    const v = this.form.get('fecha')?.value;
    if (!v) return '—';
    const [y, m, d] = v.substring(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-PA', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  horarioResumen(): string {
    const inicio = this.form.get('hora_inicio')?.value;
    const fin = this.form.get('hora_fin')?.value;
    if (!inicio) return '—';
    if (!fin) return formatoAmPm(inicio);
    const aMin = (h: string) => { const [hh, mm] = h.split(':').map(Number); return hh * 60 + (mm || 0); };
    const duracion = aMin(fin) - aMin(inicio);
    return `${formatoAmPm(inicio)} (${duracion > 0 ? duracion + ' min' : formatoAmPm(fin)})`;
  }

  elegirFranja(f: FranjaHoraria): void {
    this.form.patchValue({ hora_inicio: f.hora_inicio, hora_fin: f.hora_fin });
  }

  franjaSeleccionada(f: FranjaHoraria): boolean {
    return this.form.get('hora_inicio')?.value === f.hora_inicio && this.form.get('hora_fin')?.value === f.hora_fin;
  }

  ocupadosTexto(disp: Disponibilidad): string {
    return disp.ocupados.map((o) => `${formatoAmPm(o.hora_inicio)}–${formatoAmPm(o.hora_fin)}`).join(', ');
  }

  // Al editar una cita existente sin tocar doctor/fecha/horario, siempre se
  // puede guardar (ej. solo cambiar el estado o el motivo) aunque hoy ese
  // horario ya no aparezca disponible -- el horario del doctor pudo cambiar
  // despues de agendada. El bloqueo de disponibilidad solo aplica cuando se
  // esta fijando/moviendo el horario de la cita.
  private horarioSinCambios(doctorId = this.form.get('doctor_id')?.value): boolean {
    const original = this.editando();
    if (!original) return false;
    const v = this.form.getRawValue();
    return doctorId === original.doctor_id
      && v.sucursal_id === original.sucursal_id
      && v.fecha === original.fecha?.substring(0, 10)
      && v.hora_inicio === original.hora_inicio?.substring(0, 5)
      && v.hora_fin === original.hora_fin?.substring(0, 5);
  }

  readonly hoyISO = hoyISO;

  // Ni una cita nueva ni una que se mueve pueden quedar en el pasado (el servidor
  // valida lo mismo). Una urgencia empieza «ahora»: vale hasta que termina.
  horaPasada(): boolean {
    const v = this.form.getRawValue();
    const original = this.editando();
    if (!v.fecha || !v.hora_inicio || !v.hora_fin) return false;
    if (original && (['atendida', 'cancelada', 'no_asistio'].includes(v.estado!)
      || (v.fecha === original.fecha.substring(0, 10) && v.hora_inicio === original.hora_inicio.substring(0, 5)))) return false;
    return yaPaso(v.fecha, v.es_urgencia ? v.hora_fin : v.hora_inicio);
  }

  // Solo bloquea Guardar cuando el doctor SI tiene un horario configurado
  // (al menos un bloque, en cualquier dia) pero ese dia no atiende en la
  // sucursal elegida, o ya esta completo ahi. Un doctor que nunca
  // configuro NINGUN horario, en ninguna clinica, sigue pudiendo recibir
  // citas con total libertad, como antes de este tablero. Pero si SI
  // configuro horario, solo que en OTRA clinica (no esta), se bloquea
  // igual que si no atendiera ese dia -- que trabaje en otro lado no dice
  // nada sobre su disponibilidad aca (ver tiene_horario_en_otra_clinica).
  //
  // Si la cita es de una campana, este chequeo NO aplica: una campana
  // puede reclutar doctores que no trabajan regularmente en esa sucursal
  // (ver DISENO-CAMPANAS-MEDICAS.md seccion 9) -- lo que manda ahi es que
  // el doctor este confirmado en la campana, ya validado por el backend
  // (y el chequeo de choque campana-vs-horario, ver choqueCampana.js).
  sinDisponibilidad(): boolean {
    if (this.form.get('campana_id')?.value) return false;
    if (this.form.get('es_urgencia')?.value) return false;
    if (this.horarioSinCambios()) return false;
    const disp = this.disponibilidad();
    if (!disp) return false;
    if (!disp.tiene_horario_configurado) return disp.tiene_horario_en_otra_clinica;
    const sucursalDisp = this.disponibilidadSucursalActual();
    if (!sucursalDisp) return true;
    return !sucursalDisp.atiende || sucursalDisp.libres.length === 0;
  }

  // La cita tiene que caber en un bloque del doctor en esa sucursal (el servidor
  // valida lo mismo). Devuelve las horas en que atiende ese dia, o '' si cabe.
  fueraDeBloque(): string {
    const { campana_id, es_urgencia, hora_inicio: inicio, hora_fin: fin, estado } = this.form.getRawValue();
    const bloques = this.disponibilidadSucursalActual()?.bloques ?? [];
    if (campana_id || es_urgencia || !inicio || !fin || !bloques.length || this.horarioSinCambios()) return '';
    if (this.editando() && ['atendida', 'cancelada', 'no_asistio'].includes(estado!)) return '';
    if (bloques.some((b) => b.hora_inicio <= inicio && fin <= b.hora_fin)) return '';
    return bloques.map((b) => `de ${formatoAmPm(b.hora_inicio)} a ${formatoAmPm(b.hora_fin)}`).join(' y ');
  }

  formatoAmPm = formatoAmPm;
  direccionPrincipal = direccionPrincipal;

  // ---------- Hora de inicio/fin en formato 12h (los <select> no dependen
  // del locale del navegador, a diferencia de <input type="time">) ----------
  readonly horas12 = HORAS_12;
  readonly minutos60 = MINUTOS_60;

  partesHora(campo: 'hora_inicio' | 'hora_fin'): { h: number | null; m: string | null; periodo: 'a.m.' | 'p.m.' | null } {
    const valor = this.form.get(campo)?.value;
    if (!valor) return { h: null, m: null, periodo: null };
    return partes12(valor);
  }

  // "Hora de fin" usa combinarHoraFin12(): "12:00 a.m." solo tiene sentido
  // como fin del dia (24:00, ver hora12.util.ts) -- ej. una cita de
  // 11:30pm a 12:00am (medianoche) sin necesitar partirla en dos dias.
  actualizarHora12(campo: 'hora_inicio' | 'hora_fin', parte: 'h' | 'm' | 'periodo', valor: number | string): void {
    const actual = this.partesHora(campo);
    const h12 = parte === 'h' ? Number(valor) : actual.h ?? 12;
    const m = parte === 'm' ? String(valor) : actual.m ?? '00';
    const periodo = (parte === 'periodo' ? valor : actual.periodo ?? 'a.m.') as 'a.m.' | 'p.m.';
    const hora24 = campo === 'hora_fin' ? combinarHoraFin12(h12, m, periodo) : combinar12(h12, m, periodo);
    if (campo === 'hora_inicio') this.form.patchValue({ hora_inicio: hora24 });
    else this.form.patchValue({ hora_fin: hora24 });
  }

  // Al marcar "Es una urgencia" se rellena la hora con la del sistema
  // (una urgencia es siempre "ahora mismo") -- el usuario igual puede
  // corregirla a mano despues. Al desmarcar vuelve a regir el horario.
  onToggleUrgencia(): void {
    if (!this.form.get('es_urgencia')?.value) { this.quitarDoctorSinHorario(); return; }
    const ahora = new Date();
    const fin = new Date(ahora.getTime() + 30 * 60000);
    const otroDia = fin.getDate() !== ahora.getDate(); // una cita no pasa de medianoche
    const aTexto = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    this.form.patchValue({ hora_inicio: aTexto(ahora), hora_fin: otroDia ? '23:59' : aTexto(fin) });
  }

  cargar(): void {
    const filtros: Record<string, string> = {};
    if (this.miDoctorId()) filtros['doctor_id'] = this.miDoctorId()!;
    this.srv.listar(filtros).subscribe((data) => this.citas.set(data));
    // Mismo dato, dos vistas: si la vista Calendario esta activa se
    // refresca tambien con su propio filtro de fecha/sucursal (ver
    // cargarCalendario()), asi que cualquier guardar/eliminar existente que
    // ya llama a cargar() mantiene ambas vistas al dia sin tocarlos.
    if (this.vista() === 'calendario') this.cargarCalendario();
  }

  puedeVerHistoria(): boolean {
    return this.auth.puede('historia_clinica.ver');
  }

  // Con el permiso se edita (y se cambia el estado de) cualquier cita; un
  // doctor, solo de SUS PROPIAS citas. cargar()/cargarCalendario()
  // ya piden al backend solo sus propias citas, asi que en la practica
  // c.doctor_id siempre es el suyo -- este chequeo por fila es la misma
  // regla aplicada donde se decide mostrar el boton, en vez de confiar en
  // que el dato que llego ya viene filtrado (la validacion real, que evita
  // que alguien edite otra cita llamando la API directo, vive en el
  // backend -- ver citas.controller.js#actualizar).
  puedeEditarCita(c: Cita): boolean {
    if (!this.auth.puede('citas.editar')) return false;
    return this.auth.usuario()?.rol !== 'doctor' || c.doctor_id === this.miDoctorId();
  }

  // Mismo criterio que puedeEditarCita(), pero para el boton "+ Nueva
  // cita" (todavia no hay una cita puntual que revisar). El formulario
  // bloquea Sucursal/Especialidad/Doctor para un doctor (ver
  // abrirNuevo()/plantilla), y el backend fuerza doctor_id al propio de
  // todos modos (crear()).
  puedeCrearCita(): boolean {
    return this.auth.puede('citas.crear') && !this.sinFicha();
  }

  // La cita no se llego a atender: no tiene sentido esperar que aparezca
  // un registro de signos/consulta/receta, asi que se marca con una X en
  // vez de dejar el icono en blanco.
  citaCancelada(c: Cita): boolean {
    return c.estado === 'cancelada' || c.estado === 'no_asistio';
  }

  puedeRegistrarSignos(): boolean {
    return this.auth.puede('signos_vitales.ver');
  }

  // Solo quien creo la receta puede editarla/eliminarla. Las recetas de
  // antes de este campo (creado_por null, autor desconocido) quedan sin
  // restriccion para no bloquear registros historicos.
  puedeModificarReceta(r: Receta): boolean {
    return !r.creado_por || r.creado_por === this.auth.usuario()?.id;
  }

  // Solo quien creo el antecedente puede eliminarlo (null = autor
  // desconocido, sin restriccion) -- mismo criterio que puedeModificarReceta.
  puedeModificarAntecedente(a: PacienteAntecedente): boolean {
    return !a.creado_por || a.creado_por === this.auth.usuario()?.id;
  }

  editarFichaMedica(): void {
    const p = this.pacienteDeHistoria();
    if (!p) return;
    this.fichaMedicaForm.reset({
      alergias: p.alergias ?? '',
      tipo_sangre: p.tipo_sangre ?? '',
      medicacion_actual: p.medicacion_actual ?? '',
    });
    this.editandoFichaMedica.set(true);
  }

  guardarFichaMedica(): void {
    const p = this.pacienteDeHistoria();
    if (!p || this.guardandoFichaMedica()) return;
    this.guardandoFichaMedica.set(true);
    this.pacientesSrv.actualizarFichaMedica(p.id, this.fichaMedicaForm.getRawValue()).subscribe({
      next: (ficha) => {
        this.guardandoFichaMedica.set(false);
        this.toast.exito('Datos médicos actualizados.');
        // Si mientras tanto se abrio la consulta de otro paciente, no se toca.
        if (this.pacienteDeHistoria()?.id !== p.id) return;
        this.pacienteDeHistoria.update((actual) => actual && { ...actual, ...ficha });
        this.editandoFichaMedica.set(false);
      },
      error: (err) => {
        this.guardandoFichaMedica.set(false);
        this.toast.errorHttp(err, 'No se pudieron guardar los datos médicos');
      },
    });
  }

  abrirFormAntecedenteConsulta(): void {
    this.antecedenteConsultaForm.reset({ antecedente_id: '', fecha_inicio: hoyISO(), tratamiento: '', observacion: '' });
    this.mostrarFormAntecedenteConsulta.set(true);
  }

  cerrarFormAntecedenteConsulta(): void {
    this.mostrarFormAntecedenteConsulta.set(false);
  }

  guardarAntecedenteConsulta(): void {
    if (this.antecedenteConsultaForm.invalid) return;
    const pacienteId = this.pacienteDeHistoria()?.id;
    if (!pacienteId) return;

    const valor = this.antecedenteConsultaForm.getRawValue();
    const data = {
      antecedente_id: valor.antecedente_id,
      fecha_inicio: valor.fecha_inicio || null,
      tratamiento: valor.tratamiento || null,
      observacion: valor.observacion || null,
      // El doctor que diagnostica es el que atiende esta consulta -- se
      // toma de la cita, no se pide de nuevo en el formulario.
      doctor_id: this.citaHistoria()?.doctor_id ?? null,
    };
    this.pacienteAntecedentesSrv.crear(pacienteId, data).subscribe({
      next: () => {
        this.toast.exito('Antecedente agregado.');
        this.cerrarFormAntecedenteConsulta();
        this.pacientesSrv.obtener(pacienteId).subscribe((p) => this.pacienteDeHistoria.set(p));
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo agregar el antecedente'),
    });
  }

  eliminarAntecedenteConsulta(a: PacienteAntecedente): void {
    if (!a.id) return;
    const pacienteId = this.pacienteDeHistoria()?.id;
    this.pacienteAntecedentesSrv.eliminar(a.id).subscribe({
      next: () => {
        this.toast.exito('Antecedente eliminado.');
        this.antecedenteSeleccionado.set(null);
        if (pacienteId) this.pacientesSrv.obtener(pacienteId).subscribe((p) => this.pacienteDeHistoria.set(p));
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar el antecedente'),
    });
  }

  // Solo tiene sentido ofrecer "compartir ubicacion" si hay a donde
  // mandarlo (telefono del paciente, marcado explicitamente como que
  // recibe WhatsApp) y que mandar (enlace de la sucursal) -- logica
  // compartida con dashboard.component.ts, ver compartirUbicacionCita.util.ts.
  puedeCompartirUbicacion(c: Cita): boolean {
    return puedeCompartirUbicacionCita(c);
  }

  // Mismo criterio que puedeCompartirUbicacion(), pero evaluado ANTES de
  // guardar (todavia no existe una Cita, solo el paciente elegido en el
  // formulario) -- controla si se muestra el checkbox "Enviar Mensaje
  // WhatsApp".
  puedeEnviarWhatsappForm(): boolean {
    const pacienteId = this.form.get('paciente_id')?.value;
    const paciente = this.pacientes().find((p) => p.id === pacienteId);
    return !!paciente?.telefono && !!paciente?.acepta_whatsapp;
  }

  // wa.me abre WhatsApp Web/app con el mensaje precargado para ese numero
  // -- no requiere API ni cuenta de WhatsApp Business. Logica compartida
  // con dashboard.component.ts, ver compartirUbicacionCita.util.ts.
  whatsappUrl(c: Cita): string {
    return whatsappUrlUbicacionCita(c, this.auth.empresaActiva()?.empresa_nombre);
  }

  abrirNuevo(): void {
    this.editando.set(null);
    this.disponibilidad.set(null);
    this.tabCita.set('cita');
    // Un doctor no elige a mano doctor_id/especialidad_id (el formulario
    // los deja bloqueados, ver plantilla) -- se precargan con los suyos,
    // igual que ya hace abrirNuevoDesdeCelda() al hacer clic en una celda.
    const miId = this.miDoctorId();
    const miDoctor = miId ? this.doctores().find((d) => d.id === miId) : null;
    const doctorId = miId ?? '';
    const especialidadId = miDoctor?.especialidades[0]?.especialidad_id ?? '';
    // emitEvent:false para no disparar actualizarDisponibilidad() a mitad del
    // reset (doctor_id y fecha cambiarian en dos eventos separados, el
    // primero con el otro campo todavia con el valor viejo) -- se llama una
    // sola vez, ya con el formulario completo, justo debajo.
    // En el calendario manda la sucursal que se esta mirando.
    const sucursalId = (this.vista() === 'calendario' && this.filtroCalSucursal()) || this.sucursales()[0]?.id || '';
    this.form.reset({ sucursal_id: sucursalId, especialidad_id: especialidadId, doctor_id: doctorId, campana_id: '', es_domicilio: false, es_urgencia: false, es_virtual: false, enviar_whatsapp: false, fecha: hoyISO(), estado: 'pendiente', precio: null }, { emitEvent: false });
    this.precioTocado = false;
    this.sugerirPrecio();
    this.aplicarBloqueoCamposDoctor();
    this.aplicarBloqueoModalidad();
    this.errorGuardar.set(null);
    this.panelAbierto.set(true);
    this.cargarHorariosClinica();
    this.actualizarDisponibilidad();
    this.cargarDoctoresCampana(null);
    this.actualizarBloqueoFecha(null);
  }

  // Un doctor no puede cambiar Especialidad/Doctor/Sucursal (ni al crear
  // ni al editar) -- [attr.disabled] en la plantilla no alcanza porque el
  // ControlValueAccessor de <select> reactivo lo ignora; hay que
  // deshabilitar el FormControl en si. form.reset() no toca el estado
  // disabled de un control (solo su valor), asi que esto se llama aparte
  // cada vez que se abre el formulario. getRawValue() (usado en
  // guardar()) SI incluye el valor de un control deshabilitado, asi que
  // el valor precargado se sigue enviando igual.
  private aplicarBloqueoCamposDoctor(): void {
    const bloqueado = this.filtroDoctorBloqueado();
    // Al reagendar, el doctor si puede llevar la cita a otra sucursal donde atienda.
    const reagendando = this.editando()?.estado === 'reagendar';
    for (const nombre of ['especialidad_id', 'doctor_id', 'sucursal_id']) {
      const control = this.form.get(nombre);
      if (bloqueado && !(nombre === 'sucursal_id' && reagendando)) control?.disable({ emitEvent: false });
      else control?.enable({ emitEvent: false });
    }
  }

  abrirEditar(c: Cita): void {
    this.editando.set(c);
    this.disponibilidad.set(null);
    this.tabCita.set('cita');
    this.form.reset({
      paciente_id: c.paciente_id,
      especialidad_id: c.especialidad_id ?? '',
      doctor_id: c.doctor_id,
      sucursal_id: c.sucursal_id ?? this.sucursales()[0]?.id ?? '',
      campana_id: c.campana_id ?? '',
      es_domicilio: c.es_domicilio ?? false,
      es_urgencia: c.es_urgencia ?? false,
      es_virtual: c.es_virtual ?? false,
      enviar_whatsapp: false,
      fecha: c.fecha.substring(0, 10),
      hora_inicio: c.hora_inicio?.substring(0, 5),
      hora_fin: c.hora_fin?.substring(0, 5),
      motivo: c.motivo ?? '',
      observaciones: c.observaciones ?? '',
      estado: c.estado,
      precio: c.precio == null ? null : Number(c.precio),
    }, { emitEvent: false });
    // Al editar no se toca la tarifa ya confirmada.
    this.precioTocado = true;
    this.aplicarBloqueoCamposDoctor();
    this.aplicarBloqueoModalidad();
    this.errorGuardar.set(null);
    this.panelAbierto.set(true);
    this.cargarHorariosClinica();
    this.actualizarDisponibilidad();
    this.cargarDoctoresCampana(c.campana_id ?? null);
    this.actualizarBloqueoFecha(c.campana_id ?? null);
  }

  cerrarPanel(): void {
    this.panelAbierto.set(false);
    this.soltarSolicitud();
    this.avisoDoctor.set(null);
    this.fechaDisponibilidadDoctoresForm = null;
  }

  // El buscador no encontro a nadie con ese nombre (ni en esta clinica ni
  // en el resto de la red) -- se abre el mini-formulario de creacion
  // rapida, precargado con lo que ya se escribio.
  abrirPacienteRapido(nombre: string): void {
    this.nombreParaPacienteRapido.set(nombre);
    this.pacienteRapidoAbierto.set(true);
  }

  cerrarPacienteRapido(): void {
    this.pacienteRapidoAbierto.set(false);
  }

  onPacienteRapidoCreado(paciente: Paciente): void {
    this.agregarPacienteALista(paciente);
    // fijarSeleccion() en vez de form.patchValue(): el buscador es un
    // ControlValueAccessor, y su @Input pacientesConocidos (con el que
    // resuelve el nombre a mostrar) recien se actualiza en el PROXIMO
    // ciclo de deteccion de cambios -- form.patchValue() llamaria a
    // writeValue() ahora mismo, cuando esa lista todavia no incluye al
    // paciente recien creado, y el campo quedaria vacio.
    this.buscadorPaciente?.fijarSeleccion(paciente.id, paciente.nombre);
    this.cerrarPacienteRapido();
  }

  private agregarPacienteALista(paciente: Paciente): void {
    this.pacientes.update((lista) => [...lista.filter((p) => p.id !== paciente.id), paciente].sort((a, b) => a.nombre.localeCompare(b.nombre)));
  }

  guardar(): void {
    if (this.form.invalid) return;
    this.errorGuardar.set(null);
    const actual = this.editando();
    const esNueva = !actual;
    // enviar_whatsapp es solo una preferencia de esta pantalla, no un
    // campo de la cita -- se saca del payload antes de mandarlo al backend.
    const { enviar_whatsapp, ...valores } = this.form.getRawValue();
    const { visita, error }: LugarElegido = valores.es_domicilio ? this.lugarVisita : {};
    if (error) return this.errorGuardar.set(error);
    if (this.solicitud() && valores.precio == null) return this.errorGuardar.set('Escribe la tarifa de la consulta: la persona debe conocerla antes de la cita.');
    const data = { ...valores, visita, solicitud_id: this.solicitud()?.id };
    const req = actual ? this.srv.actualizar(actual.id, data) : this.srv.crear(data);
    req.subscribe({
      next: (citaGuardada) => {
        this.cerrarPanel();
        this.cargar();
        if (citaGuardada.aviso_correo) this.avisarNuevaFecha(citaGuardada);
        else this.toast.exito(esNueva ? 'Cita creada.' : 'Cita actualizada.');
        // Solo al crear (no al editar/reagendar), y solo si se marco el
        // checkbox: si ademas se puede compartir la ubicacion por WhatsApp,
        // se abre el chat con el mensaje ya redactado -- falta un clic
        // humano en "Enviar" (WhatsApp no permite enviar sin esa
        // confirmacion sin la API de negocio).
        if (esNueva && enviar_whatsapp && this.puedeCompartirUbicacion(citaGuardada)) {
          window.open(this.whatsappUrl(citaGuardada), '_blank');
        }
      },
      error: (err) => this.errorGuardar.set(err?.error?.mensaje || 'No se pudo guardar la cita'),
    });
  }

  async eliminar(c: Cita): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar esta cita?',
      mensaje: `${c.paciente_nombre || 'Paciente'}, ${formatoFechaCorta(c.fecha)} a las ${this.formatoAmPm(c.hora_inicio)} No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminar(c.id).subscribe({
      next: () => { this.toast.exito('Cita eliminada.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar la cita'),
    });
  }

  abrirHistoria(c: Cita): void {
    this.citaHistoria.set(c);
    this.tabHistoria.set('consulta');
    this.historia.set(null);
    // El dropdown de estado maneja los 3 desenlaces de una consulta
    // (atendida/cancelada/reagendar), mas "pendiente" si la cita todavia
    // esta vigente -- si la cita esta en otro estado (confirmada,
    // no_asistio) o "pendiente" ya no aplica (cita vencida), se ofrece
    // "Atendida" por defecto en vez de un valor que el dropdown no puede
    // representar.
    const estadosValidos: EstadoCita[] = this.citaVigente(c)
      ? ['pendiente', 'atendida', 'cancelada', 'reagendar']
      : ['atendida', 'cancelada', 'reagendar'];
    this.sinFinalizar.set(!!c.video_vigente);
    const estadoInicial = c.video_vigente || estadosValidos.includes(c.estado) ? c.estado : 'atendida';
    // Si todavia no existe historia clinica para esta cita, se precarga el
    // motivo que ya quedo anotado al agendarla (c.motivo) para que el
    // doctor no tenga que volver a escribirlo -- si ya hay una historia
    // guardada, se respeta tal cual lo que el doctor escribio ahi.
    this.historiaForm.reset({ motivo_consulta: c.motivo ?? '', estado: estadoInicial });
    this.cargandoHistoria.set(true);
    this.srv.obtenerHistoria(c.id).subscribe({
      next: (data) => {
        this.historia.set(data);
        this.historiaForm.reset({ ...data, estado: estadoInicial });
        this.cargandoHistoria.set(false);
      },
      error: () => this.cargandoHistoria.set(false), // 404: todavia no tiene historia, se crea desde cero
    });

    this.pacienteDeHistoria.set(null);
    this.antecedenteSeleccionado.set(null);
    this.mostrarFormAntecedenteConsulta.set(false);
    this.editandoFichaMedica.set(false);
    this.pacientesSrv.obtener(c.paciente_id).subscribe({
      next: (data) => this.pacienteDeHistoria.set(data),
      error: () => this.pacienteDeHistoria.set(null),
    });

    this.laboratoriosDeHistoria.set([]);
    this.cargandoLaboratoriosHistoria.set(true);
    this.pacientesSrv.laboratorioHistorial(c.paciente_id).subscribe({
      next: (data) => { this.laboratoriosDeHistoria.set(data); this.cargandoLaboratoriosHistoria.set(false); },
      error: () => this.cargandoLaboratoriosHistoria.set(false),
    });

    this.signosVitalesDeHistoria.set([]);
    this.cargandoSignosHistoria.set(true);
    this.pacientesSrv.signosVitalesHistorial(c.paciente_id).subscribe({
      next: (data) => { this.signosVitalesDeHistoria.set(data); this.cargandoSignosHistoria.set(false); },
      error: () => this.cargandoSignosHistoria.set(false),
    });

    this.cargarEnlaces(c.paciente_id);
    this.recargarRecetasDeHistoria(c);
    this.mostrarFormularioReceta.set(false);
    this.recetaEditando.set(null);

    // Signos vitales propios de esta cita (para el formulario de agregar/editar
    // dentro del tab), separado de signosVitalesDeHistoria (lista de solo lectura
    // con TODAS las citas del paciente).
    this.signosVitales.set(null);
    this.signosForm.reset();
    this.srv.obtenerSignosVitales(c.id).subscribe({
      next: (data) => { this.signosVitales.set(data); this.signosForm.reset({ ...data }); },
      error: () => {}, // 404: esta cita todavia no tiene signos vitales
    });
  }

  private recargarSignosDeHistoria(c: Cita): void {
    this.signosVitalesDeHistoria.set([]);
    this.cargandoSignosHistoria.set(true);
    this.pacientesSrv.signosVitalesHistorial(c.paciente_id).subscribe({
      next: (data) => { this.signosVitalesDeHistoria.set(data); this.cargandoSignosHistoria.set(false); },
      error: () => this.cargandoSignosHistoria.set(false),
    });
  }

  private recargarRecetasDeHistoria(c: Cita): void {
    this.recetasDeHistoria.set([]);
    this.cargandoRecetasHistoria.set(true);
    this.pacientesSrv.recetasHistorial(c.paciente_id).subscribe({
      next: (data) => { this.recetasDeHistoria.set(data); this.cargandoRecetasHistoria.set(false); },
      error: () => this.cargandoRecetasHistoria.set(false),
    });
  }

  cerrarHistoria(): void {
    this.videollamada.set(null);
    this.citaHistoria.set(null);
  }

  inicialesPaciente(nombre: string | undefined): string {
    return (nombre || '')
      .split(' ')
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('');
  }

  // Atajo del encabezado: guarda lo escrito en la pestana Consulta y deja
  // la cita como atendida, sin importar el estado elegido en el formulario.
  async finalizarConsulta(): Promise<void> {
    const cita = this.citaHistoria();
    if (!cita || this.cargandoHistoria()) return;
    if (this.signosForm.dirty && !this.signosBloqueado(cita)) {
      this.tabHistoria.set('signos');
      this.toast.advertencia('Hay signos vitales sin guardar. Guárdalos o descártalos antes de finalizar.');
      return;
    }
    if (this.mostrarFormularioReceta() && this.recetaForm.dirty) {
      this.tabHistoria.set('recetas');
      this.toast.advertencia('Hay una receta sin guardar. Guárdala o cancélala antes de finalizar.');
      return;
    }
    if (this.editandoFichaMedica() && this.fichaMedicaForm.dirty) {
      this.tabHistoria.set('antecedentes');
      this.toast.advertencia('Hay datos médicos sin guardar. Guárdalos o cancélalos antes de finalizar.');
      return;
    }
    const sinDiagnostico = !this.historiaForm.value.diagnostico?.trim();
    if (!(await this.confirm.confirmar({
      titulo: '¿Finalizar la consulta?',
      mensaje: `Se guarda la consulta y la cita de ${cita.paciente_nombre} queda como atendida.${this.videollamada() ? ' La videollamada se cerrará.' : ''}${sinDiagnostico ? ' No has escrito un diagnóstico.' : ''}`,
      aceptar: 'Finalizar',
    }))) return;
    this.historiaForm.patchValue({ estado: 'atendida' });
    this.guardarHistoria();
  }

  // Solo imprime lo guardado: un papel no debe decir algo que no quedo en
  // la historia.
  imprimirResumenConsulta(): void {
    const c = this.citaHistoria();
    if (!c) return;
    if (this.historiaForm.dirty || this.signosForm.dirty) {
      this.toast.advertencia('Hay cambios sin guardar. Guárdalos antes de imprimir el resumen.');
      return;
    }
    const empresa = this.auth.empresaActiva();
    const h = this.historia();
    const s = this.signosVitales();
    const p = this.pacienteDeHistoria();
    const seccion = (titulo: string, texto: string | null | undefined): any[] => texto
      ? [{ text: titulo, bold: true, margin: [0, 10, 0, 2] }, { text: texto }] : [];
    const signos = s ? [
      ['Temperatura', s.temperatura, '°C'], ['Peso', s.peso, 'kg'], ['Talla', s.talla, 'cm'], ['IMC', s.imc, ''],
      ['Presión arterial', s.presion_sistolica && s.presion_diastolica ? `${s.presion_sistolica}/${s.presion_diastolica}` : null, 'mmHg'],
      ['Glucosa', s.glucosa, 'mg/dL'], ['HbA1c', s.glucosa_glicosilada, '%'],
    ].filter(([, v]) => v !== null && v !== undefined).map(([n, v, u]) => `${n}: ${v} ${u}`.trim()).join('  ·  ') : '';
    const recetas = this.recetasDeHistoria().filter((r) => r.cita_id === c.id)
      .flatMap((r) => r.medicamentos.map((m) => [m.medicamento, m.dosis, m.frecuencia, m.duracion].filter(Boolean).join(' · ')));

    const doc: TDocumentDefinitions = {
      pageMargins: [30, 30, 30, 30],
      content: [
        ...(encabezadoClinica(empresa?.empresa_logo, empresa?.empresa_nombre, 'Resumen de consulta') as any[]),
        { text: `Paciente: ${c.paciente_nombre}${p?.identificacion ? '  ·  Cédula ' + p.identificacion : ''}`, margin: [0, 0, 0, 2] },
        { text: `Doctor: ${c.doctor_nombre}${c.especialidad_nombre ? '  ·  ' + c.especialidad_nombre : ''}`, margin: [0, 0, 0, 2] },
        { text: `Fecha: ${formatoFechaCorta(c.fecha)}  ·  ${c.sucursal_nombre ?? ''}`, color: '#64748b' },
        ...seccion('Signos vitales', signos),
        ...seccion('Motivo de consulta', h?.motivo_consulta),
        ...seccion('Diagnóstico', h?.diagnostico),
        ...seccion('Tratamiento', h?.tratamiento),
        ...seccion('Notas', h?.notas),
        ...(recetas.length ? [{ text: 'Medicamentos recetados', bold: true, margin: [0, 10, 0, 2] }, { ul: recetas }] : []) as any[],
      ],
      defaultStyle: { fontSize: 10 },
    };
    generarPdf(doc);
  }

  // Ultimo valor de cada signo, con su fecha: puede venir de una consulta
  // anterior si en la mas reciente no se tomo.
  kpisSignos = computed(() => {
    const lista = this.signosVitalesDeHistoriaDesc();
    const ultimo = (tiene: (s: SignosVitales) => unknown) => lista.find((s) => tiene(s) !== null && tiene(s) !== undefined);
    const t = ultimo((s) => s.temperatura);
    const p = lista.find((s) => s.presion_sistolica && s.presion_diastolica);
    const i = ultimo((s) => s.imc);
    const g = ultimo((s) => s.glucosa);
    const kpi = (nombre: string, s: SignosVitales | undefined, valor: unknown, unidad: string, tipo: TipoSigno) => ({
      nombre, valor: s ? String(valor) : '-', unidad: s ? unidad : '', fecha: s?.fecha_cita ?? null, estado: s ? this.clasificarSigno(s, tipo) : null,
    });
    return [
      kpi('Temperatura', t, t?.temperatura, '°C', 'temperatura'),
      kpi('Presión arterial', p, `${p?.presion_sistolica}/${p?.presion_diastolica}`, 'mmHg', 'presion'),
      kpi('IMC', i, i?.imc, '', 'imc'),
      kpi('Glucosa', g, g?.glucosa, 'mg/dL', 'glucosa'),
    ];
  });

  private clasificarSigno(s: SignosVitales, tipo: TipoSigno): { etiqueta: string; clase: string } | null {
    // Los numeric de Postgres llegan como texto.
    const n = (v: number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
    switch (tipo) {
      case 'temperatura': return n(s.temperatura) ? clasificarTemperatura(n(s.temperatura)) : null;
      case 'imc': return n(s.imc) ? clasificarImc(n(s.imc)) : null;
      case 'glucosa': return n(s.glucosa) ? clasificarGlucosa(n(s.glucosa)) : null;
      case 'presion': return n(s.presion_sistolica) && n(s.presion_diastolica)
        ? clasificarPresion(n(s.presion_sistolica), n(s.presion_diastolica)) : null;
    }
  }

  // Color del texto en el historial; lo normal queda sin resaltar.
  alertaSigno(s: SignosVitales, tipo: TipoSigno): string {
    const clase = this.clasificarSigno(s, tipo)?.clase;
    return clase === 'badge-red' ? 'alerta-roja' : clase === 'badge-amber' ? 'alerta-ambar' : '';
  }

  restablecerSignos(): void {
    this.signosForm.reset({ ...(this.signosVitales() ?? {}) });
  }

  sexoLegible(sexo: string): string {
    return sexo === 'M' ? 'Masculino' : sexo === 'F' ? 'Femenino' : sexo;
  }

  guardarHistoria(): void {
    const cita = this.citaHistoria();
    if (!cita) return;
    const data = this.historiaForm.getRawValue();
    const existente = this.historia();
    const req = existente ? this.srv.actualizarHistoria(cita.id, data) : this.srv.crearHistoria(cita.id, data);
    req.subscribe({
      next: (h) => {
        this.toast.exito('Historia clínica guardada.');
        this.historia.set(h);
        this.cargar(); // refleja el cambio de estado a "atendida" en la tabla
        // En plena videollamada se guarda sin salir; si se finalizo, se cierra
        // aqui y, al salir de la sala, tambien en el dispositivo del paciente.
        if (!this.videollamada() || data.estado !== cita.estado) this.cerrarHistoria();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar la historia clinica'),
    });
  }

  abrirSignos(c: Cita): void {
    this.citaSignos.set(c);
    this.signosVitales.set(null);
    this.signosForm.reset();
    this.cargandoSignos.set(true);
    this.srv.obtenerSignosVitales(c.id).subscribe({
      next: (data) => {
        this.signosVitales.set(data);
        this.signosForm.reset({ ...data });
        this.cargandoSignos.set(false);
      },
      error: () => this.cargandoSignos.set(false), // 404: todavia no se han tomado
    });
  }

  cerrarSignos(): void { this.citaSignos.set(null); }

  // Se recalcula en cada deteccion de cambios mientras se escribe peso/talla,
  // para mostrar el IMC y su clasificacion antes de guardar (el IMC real se
  // calcula y persiste en la base de datos; esto es solo la vista previa).
  estadoImc(): { valor: number; etiqueta: string; clase: string } | null {
    const peso = Number(this.signosForm.get('peso')?.value);
    const talla = Number(this.signosForm.get('talla')?.value);
    if (!peso || !talla) return null;

    const tallaM = talla / 100;
    const valor = Math.round((peso / (tallaM * tallaM)) * 100) / 100;
    return { valor, ...clasificarImc(valor) };
  }

  // Igual que estadoImc(): vista previa en vivo mientras se escribe.
  estadoPresion(): { etiqueta: string; clase: string } | null {
    const sistolica = Number(this.signosForm.get('presion_sistolica')?.value);
    const diastolica = Number(this.signosForm.get('presion_diastolica')?.value);
    if (!sistolica || !diastolica) return null;
    return clasificarPresion(sistolica, diastolica);
  }

  estadoGlucosa(): { etiqueta: string; clase: string } | null {
    const glucosa = Number(this.signosForm.get('glucosa')?.value);
    if (!glucosa) return null;
    return clasificarGlucosa(glucosa);
  }

  // Solo se puede registrar/editar signos vitales el mismo dia de la
  // consulta o el dia siguiente; pasado eso el backend tambien lo rechaza
  // (esto es solo para deshabilitar el formulario antes de intentarlo).
  diasDesdeConsulta(cita: Cita): number {
    const hoy = hoyISO();
    const msPorDia = 24 * 60 * 60 * 1000;
    return Math.round((new Date(hoy).getTime() - new Date(cita.fecha).getTime()) / msPorDia);
  }

  // La opcion "Pendiente" del estado de la cita solo tiene sentido si la
  // cita todavia no paso en el tiempo (hoy o una fecha futura).
  citaVigente(cita: Cita | null | undefined): boolean {
    if (!cita) return false;
    return cita.fecha.substring(0, 10) >= hoyISO();
  }

  signosBloqueado(cita: Cita | null | undefined): boolean {
    if (!cita) return false;
    return this.diasDesdeConsulta(cita) > 1;
  }

  guardarSignos(): void {
    const desdeDrawer = this.citaSignos();
    const desdeConsulta = this.citaHistoria();
    const cita = desdeDrawer ?? desdeConsulta;
    if (!cita || this.signosBloqueado(cita)) return;
    const data = this.signosForm.getRawValue();
    const existente = this.signosVitales();
    const req = existente ? this.srv.actualizarSignosVitales(cita.id, data) : this.srv.crearSignosVitales(cita.id, data);
    req.subscribe({
      next: (sv) => {
        this.toast.exito('Signos vitales guardados.');
        this.signosVitales.set(sv);
        this.signosForm.markAsPristine();
        this.cargar();
        if (desdeDrawer) this.cerrarSignos();
        else if (desdeConsulta) this.recargarSignosDeHistoria(desdeConsulta);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudieron guardar los signos vitales'),
    });
  }

  crearMedicamentoGroup(m?: Partial<{ medicamento: string; dosis: string; frecuencia: string; duracion: string; indicaciones: string }>) {
    return this.fb.group({
      medicamento: [m?.medicamento ?? '', Validators.required],
      dosis: [m?.dosis ?? ''],
      frecuencia: [m?.frecuencia ?? ''],
      duracion: [m?.duracion ?? ''],
      indicaciones: [m?.indicaciones ?? ''],
    });
  }

  get medicamentosArray(): FormArray {
    return this.recetaForm.get('medicamentos') as FormArray;
  }

  agregarMedicamento(): void {
    this.medicamentosArray.push(this.crearMedicamentoGroup());
  }

  quitarMedicamento(i: number): void {
    if (this.medicamentosArray.length > 1) this.medicamentosArray.removeAt(i);
  }

  abrirRecetas(c: Cita): void {
    this.citaReceta.set(c);
    this.cargarEnlaces(c.paciente_id);
    this.recetas.set([]);
    this.mostrarFormularioReceta.set(false);
    this.recetaEditando.set(null);
    this.cargandoRecetas.set(true);
    this.srv.listarRecetas(c.id).subscribe({
      next: (data) => { this.recetas.set(data); this.cargandoRecetas.set(false); },
      error: () => this.cargandoRecetas.set(false),
    });
  }

  cerrarRecetas(): void { this.citaReceta.set(null); }

  nuevaReceta(): void {
    this.recetaEditando.set(null);
    this.recetaForm.reset({ indicaciones_generales: '' });
    this.medicamentosArray.clear();
    this.medicamentosArray.push(this.crearMedicamentoGroup());
    this.mostrarFormularioReceta.set(true);
  }

  editarReceta(r: Receta): void {
    this.recetaEditando.set(r);
    this.recetaForm.reset({ indicaciones_generales: r.indicaciones_generales ?? '' });
    this.medicamentosArray.clear();
    r.medicamentos.forEach((m) => this.medicamentosArray.push(this.crearMedicamentoGroup(m as any)));
    this.mostrarFormularioReceta.set(true);
  }

  cancelarFormularioReceta(): void {
    this.mostrarFormularioReceta.set(false);
    this.recetaEditando.set(null);
  }

  // El formulario de receta se reusa en dos lugares: el drawer dedicado
  // "Receta" (citaReceta) y el tab "Recetas" dentro de "Consulta"
  // (citaHistoria) -- solo uno de los dos esta abierto a la vez.
  guardarReceta(): void {
    const desdeDrawer = this.citaReceta();
    const desdeConsulta = this.citaHistoria();
    const cita = desdeDrawer ?? desdeConsulta;
    if (!cita || this.recetaForm.invalid) return;
    const data = this.recetaForm.getRawValue();
    const existente = this.recetaEditando();
    const req = existente ? this.srv.actualizarReceta(existente.id, data) : this.srv.crearReceta(cita.id, data);
    req.subscribe({
      next: () => {
        this.toast.exito('Receta guardada.');
        this.mostrarFormularioReceta.set(false);
        this.recetaEditando.set(null);
        if (desdeDrawer) this.abrirRecetas(desdeDrawer);
        else if (desdeConsulta) this.recargarRecetasDeHistoria(desdeConsulta);
        this.cargar();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar la receta'),
    });
  }

  async eliminarReceta(r: Receta): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar esta receta?',
      mensaje: 'No se puede deshacer.',
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminarReceta(r.id).subscribe({
      next: () => {
        this.toast.exito('Receta eliminada.');
        const desdeDrawer = this.citaReceta();
        const desdeConsulta = this.citaHistoria();
        if (desdeDrawer) this.abrirRecetas(desdeDrawer);
        else if (desdeConsulta) this.recargarRecetasDeHistoria(desdeConsulta);
        this.cargar();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar la receta'),
    });
  }

  imprimirReceta(r: Receta): void {
    generarPdf(pdfReceta(r, this.contextoDocumento(r, this.citaReceta()?.especialidad_nombre)));
  }

  imprimirOrdenLaboratorio(o: OrdenLaboratorio): void {
    const categorias = new Map(this.examenesLabCatalogo().map((e) => [e.id, e.categoria_nombre]));
    const examenes = o.examenes.map((e) => ({ ...e, categoria_nombre: e.examen_id ? categorias.get(e.examen_id) : null }));
    const fecha_cita = o.fecha_cita || this.citaLaboratorio()?.fecha;
    generarPdf(pdfOrdenLaboratorio({ ...o, examenes, fecha_cita }, this.contextoDocumento(o)));
  }

  private contextoDocumento(d: { doctor_nombre?: string }, especialidad?: string): ContextoDocumento {
    const empresa = this.auth.empresaActiva();
    const c = this.citaDelDocumento();
    return {
      empresa_nombre: empresa?.empresa_nombre,
      empresa_logo: empresa?.empresa_logo,
      doctor_nombre: d.doctor_nombre || c?.doctor_nombre || '',
      especialidad,
      paciente_nombre: c?.paciente_nombre || '',
    };
  }

  // Los paneles de Receta y Laboratorio se abren sobre la lista; si no, es la consulta.
  private citaDelDocumento(): Cita | null {
    return this.citaReceta() ?? this.citaLaboratorio() ?? this.citaHistoria();
  }

  // ---------- Enviar una receta u orden por WhatsApp, con un enlace ----------
  // Los enlaces vigentes del paciente, por id de la receta u orden.
  enlaces = signal<Record<string, EnlaceDocumento>>({});

  private cargarEnlaces(pacienteId: string): void {
    this.enlaces.set({});
    this.documentosSrv.listar(pacienteId).subscribe({
      next: (lista) => this.enlaces.set(Object.fromEntries(lista.map((e) => [e.documento_id, e]))),
      error: () => {}, // solo informa; sin esto igual se puede enviar
    });
  }

  // Por que no se le puede mandar un documento por WhatsApp; '' si se puede.
  motivoSinWhatsapp(): string {
    const c = this.citaDelDocumento();
    if (!this.auth.puede('historia_clinica.crear')) return 'Tu rol no puede enviar documentos';
    if (!this.soloDigitos(c?.paciente_telefono)) return 'El paciente no tiene teléfono registrado';
    return c?.paciente_acepta_whatsapp ? '' : 'El paciente no tiene marcado que recibe WhatsApp';
  }

  enviarReceta(r: Receta): Promise<void> { return this.enviarPorWhatsapp('receta', r); }
  enviarOrdenLaboratorio(o: OrdenLaboratorio): Promise<void> { return this.enviarPorWhatsapp('orden', o); }

  private async enviarPorWhatsapp(tipo: TipoDocumento, d: { id: string; fecha_cita?: string; doctor_nombre?: string }): Promise<void> {
    const c = this.citaDelDocumento();
    if (!c || this.motivoSinWhatsapp()) return;
    const que = tipo === 'receta' ? 'la receta' : 'la orden de laboratorio';
    if (!(await this.confirm.confirmar({
      titulo: `¿Enviar ${que} por WhatsApp?`,
      mensaje: `Se abre el chat de ${c.paciente_nombre} (${c.paciente_telefono}) con un enlace para verla y descargarla en PDF. Vence en 7 días y pide su fecha de nacimiento.${this.enlaces()[d.id] ? ' El enlace anterior dejará de funcionar.' : ''}`,
      aceptar: 'Abrir WhatsApp',
    }))) return;

    // La ventana se abre ya, con el clic: despues de esperar al servidor el
    // navegador la bloquearia.
    const ventana = window.open('', '_blank');
    this.documentosSrv.crear(tipo, d.id).subscribe({
      next: (e) => {
        this.enlaces.update((m) => ({ ...m, [d.id]: e }));
        const vence = new Date(e.expira_en).toLocaleDateString('en-GB');
        const texto = [
          `Hola ${c.paciente_nombre}, ya está lista ${que} de tu consulta del ${formatoFechaCorta(d.fecha_cita || c.fecha)} con ${d.doctor_nombre || c.doctor_nombre}.`,
          // WhatsApp no deja poner el enlace detras de una palabra: va justo debajo.
          `*Descarga tu ${tipo === 'receta' ? 'receta' : 'orden'} AQUÍ:*\n${location.origin}/d/${e.token}`,
          `Para verla, escribe tu fecha de nacimiento. El enlace vence el ${vence}.`,
        ].join('\n\n');
        const url = `https://wa.me/${this.soloDigitos(c.paciente_telefono)}?text=${encodeURIComponent(texto)}`;
        if (ventana) {
          ventana.opener = null;
          ventana.location.href = url;
        } else {
          this.toast.advertencia('El navegador bloqueó la ventana de WhatsApp. Permite las ventanas emergentes de esta página e inténtalo de nuevo.');
        }
      },
      error: (err) => {
        ventana?.close();
        this.toast.errorHttp(err, 'No se pudo crear el enlace');
      },
    });
  }

  async anularEnlace(e: EnlaceDocumento): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Anular este enlace?',
      mensaje: 'El paciente ya no podrá abrirlo. Puedes enviarle otro cuando quieras.',
      aceptar: 'Anular',
      peligroso: true,
    }))) return;
    this.documentosSrv.anular(e.id).subscribe({
      next: () => {
        this.enlaces.update(({ [e.documento_id]: _, ...resto }) => resto);
        this.toast.exito('Enlace anulado.');
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo anular el enlace'),
    });
  }

  crearExamenGroup(e?: Partial<{ examen_id: string | null; nombre_examen: string; valor_referencia: string; resultado: string; unidad: string }>) {
    return this.fb.group({
      examen_id: [e?.examen_id ?? null],
      nombre_examen: [e?.nombre_examen ?? '', Validators.required],
      valor_referencia: [e?.valor_referencia ?? ''],
      resultado: [e?.resultado ?? ''],
      unidad: [e?.unidad ?? ''],
    });
  }

  get examenesArray(): FormArray {
    return this.laboratorioForm.get('examenes') as FormArray;
  }

  agregarExamen(): void {
    this.examenesArray.push(this.crearExamenGroup());
    this.laboratorioForm.markAsDirty();
  }

  quitarExamen(i: number): void {
    this.examenesArray.removeAt(i);
    this.laboratorioForm.markAsDirty();
  }

  // Checklist del catalogo: marca/desmarca un examen agregando o quitando
  // su fila correspondiente en examenesArray (identificada por examen_id).
  examenMarcado(examenId: string): boolean {
    return this.examenesArray.controls.some((c) => c.get('examen_id')?.value === examenId);
  }

  toggleExamenCatalogo(ex: ExamenLaboratorioCatalogo): void {
    const idx = this.examenesArray.controls.findIndex((c) => c.get('examen_id')?.value === ex.id);
    if (idx >= 0) {
      this.examenesArray.removeAt(idx);
    } else {
      this.examenesArray.push(this.crearExamenGroup({
        examen_id: ex.id,
        nombre_examen: ex.nombre,
        valor_referencia: ex.valor_referencia ?? '',
        unidad: ex.unidad ?? '',
      }));
    }
    this.laboratorioForm.markAsDirty();
  }

  abrirLaboratorio(c: Cita): void {
    this.citaLaboratorio.set(c);
    this.cargarEnlaces(c.paciente_id);
    this.ordenesLaboratorio.set([]);
    this.mostrarFormularioLaboratorio.set(false);
    this.laboratorioEditando.set(null);
    this.cargandoLaboratorio.set(true);
    this.srv.listarLaboratorio(c.id).subscribe({
      next: (data) => { this.ordenesLaboratorio.set(data); this.cargandoLaboratorio.set(false); },
      error: () => this.cargandoLaboratorio.set(false),
    });
  }

  cerrarLaboratorio(): void { this.citaLaboratorio.set(null); }

  nuevaOrdenLaboratorio(): void {
    this.laboratorioEditando.set(null);
    this.laboratorioForm.reset({ estado: 'pendiente', observaciones: '' });
    this.examenesArray.clear();
    this.mostrarFormularioLaboratorio.set(true);
  }

  editarOrdenLaboratorio(o: OrdenLaboratorio): void {
    this.laboratorioEditando.set(o);
    this.laboratorioForm.reset({ estado: o.estado, observaciones: o.observaciones ?? '' });
    this.examenesArray.clear();
    o.examenes.forEach((e) => this.examenesArray.push(this.crearExamenGroup(e as any)));
    this.mostrarFormularioLaboratorio.set(true);
  }

  cancelarFormularioLaboratorio(): void {
    this.mostrarFormularioLaboratorio.set(false);
    this.laboratorioEditando.set(null);
  }

  guardarOrdenLaboratorio(): void {
    const cita = this.citaLaboratorio();
    if (!cita || this.laboratorioForm.invalid) return;
    const data = this.laboratorioForm.getRawValue();
    const existente = this.laboratorioEditando();
    const req = existente ? this.srv.actualizarLaboratorio(existente.id, data) : this.srv.crearLaboratorio(cita.id, data);
    req.subscribe({
      next: () => {
        this.toast.exito('Orden de laboratorio guardada.');
        this.mostrarFormularioLaboratorio.set(false);
        this.laboratorioEditando.set(null);
        this.abrirLaboratorio(cita);
        this.cargar();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar la orden de laboratorio'),
    });
  }

  async eliminarOrdenLaboratorio(o: OrdenLaboratorio): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar esta orden de laboratorio?',
      mensaje: 'Se eliminan también sus exámenes y resultados. No se puede deshacer.',
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminarLaboratorio(o.id).subscribe({
      next: () => {
        this.toast.exito('Orden de laboratorio eliminada.');
        const cita = this.citaLaboratorio();
        if (cita) this.abrirLaboratorio(cita);
        this.cargar();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar la orden de laboratorio'),
    });
  }

  soloDigitos(telefono: string | null | undefined): string {
    return (telefono || '').replace(/\D/g, '');
  }

  // Mensaje de WhatsApp para un familiar (tab Familiares de Consulta
  // Medica): cabecera con el contexto de la consulta abierta -- a
  // diferencia del paciente (que puede tener citas con varios doctores
  // en varias sucursales), aqui SI hay una cita puntual de referencia
  // (citaHistoria), asi que no hace falta pedir nada aparte.
  whatsappUrlFamiliar(f: FamiliarPaciente): string {
    const c = this.citaHistoria();
    const empresa = this.auth.empresaActiva()?.empresa_nombre || '';
    const idCorto = (c?.paciente_id || '').split('-')[0];
    const lineas = [
      `Clinica: ${empresa}`,
      `Sucursal: ${c?.sucursal_nombre || ''}`,
      `Doctor: ${c?.doctor_nombre || ''}`,
      `Paciente: ${c?.paciente_nombre || ''}`,
      `ID: ${idCorto}`,
    ];
    if (c?.sucursal_telefono) lineas.push(`Telefono sucursal: ${c.sucursal_telefono}${c.sucursal_acepta_whatsapp ? ' (WhatsApp)' : ''}`);
    if (c?.sucursal_google_maps_url) {
      lineas.push('', `Ubicacion (Google Maps): ${c.sucursal_google_maps_url}`);
      const coords = extraerLatLng(c.sucursal_google_maps_url);
      if (coords) lineas.push(`Abrir con Waze: https://waze.com/ul?ll=${coords[0]},${coords[1]}&navigate=yes`);
    }
    return `https://wa.me/${this.soloDigitos(f.telefono)}?text=${encodeURIComponent(lineas.join('\n'))}`;
  }
}

function formatearFecha(iso: string | null | undefined): string {
  if (!iso) return '';
  const [anio, mes, dia] = iso.substring(0, 10).split('-');
  return `${dia}/${mes}/${anio}`;
}

function fechaISO(d: Date): string {
  const anio = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}
