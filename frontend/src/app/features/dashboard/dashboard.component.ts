import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { forkJoin } from 'rxjs';
import { PacientesService } from '../../core/services/pacientes.service';
import { DoctoresService } from '../../core/services/doctores.service';
import { CitasService } from '../../core/services/citas.service';
import { SucursalesService } from '../../core/services/sucursales.service';
import { SolicitudesService } from '../../core/services/solicitudes.service';
import { AuthService } from '../../core/services/auth.service';
import { Cita, Doctor, LaboratorioPendiente, Paciente, Sucursal } from '../../core/models/models';
import { formatoAmPm } from '../../core/utils/hora12.util';
import { hoyISO } from '../../core/utils/fecha.util';
import { colorEstadoCita, estadoEfectivo } from '../citas/calendario/calendario.util';
import { MiniCalendarioMesComponent } from '../citas/calendario/mini-calendario-mes.component';
import { extraerLatLng } from '../../core/components/mapa-selector/mapa-selector.component';
import { puedeCompartirUbicacionCita, whatsappUrlUbicacionCita } from '../../core/utils/compartirUbicacionCita.util';
import { TarjetaGuiaComponent } from '../../core/guia/tarjeta-guia.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MiniCalendarioMesComponent, TarjetaGuiaComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent implements OnInit {
  pacientes = signal<Paciente[]>([]);
  doctores = signal<Doctor[]>([]);
  citas = signal<Cita[]>([]);
  sucursales = signal<Sucursal[]>([]);
  laboratoriosPendientes = signal<LaboratorioPendiente[]>([]);
  // Solicitudes de cita de la pagina publica que esperan respuesta (null = no se pudo saber).
  solicitudesPendientes = signal<number | null>(null);
  private readonly solicitudesSrv = inject(SolicitudesService);
  mostrarPendientesLaboratorio = signal(false);

  // Fecha que se esta consultando en "Agenda del dia" (por defecto, hoy).
  fechaAgenda = signal<string>(hoyISO());

  // Filtro de sucursal para todo el tablero -- '' = "Todas" (vista agregada
  // por defecto, ver DISENO-ZONA-HORARIA-SUCURSALES.md seccion 4.3).
  sucursalFiltro = signal<string>('');
  colorEstadoCita = colorEstadoCita;
  estadoEfectivo = estadoEfectivo;

  citasFiltradas = computed(() => {
    const sucursalId = this.sucursalFiltro();
    if (!sucursalId) return this.citas();
    return this.citas().filter((c) => c.sucursal_id === sucursalId);
  });

  pacientesActivos = computed(() => this.pacientes().filter((p) => p.activo).length);
  doctoresActivos = computed(() => this.doctores().filter((d) => d.activo).length);
  citasHoy = computed(() => this.citasFiltradas().filter((c) => c.fecha.substring(0, 10) === hoyISO()).length);
  citasPendientes = computed(() => this.citasFiltradas().filter((c) => c.estado === 'pendiente' || c.estado === 'confirmada').length);
  citasPorReagendar = computed(() => this.citasFiltradas().filter((c) => c.estado === 'reagendar').length);

  // Cumpleanos del dia mostrado en la Agenda (hoy por defecto, o la fecha
  // elegida) -- compara solo mes/dia de fecha_nacimiento, sin el anio.
  cumpleanosDelDia = computed(() => {
    const mesDia = this.fechaAgenda().substring(5, 10);
    return this.pacientes().filter((p) => p.activo && p.fecha_nacimiento?.substring(5, 10) === mesDia);
  });
  mesDiaParaFiltro = computed(() => this.fechaAgenda().substring(5, 10));

  esHoy = computed(() => this.fechaAgenda() === hoyISO());

  agendaDelDia = computed(() =>
    this.citasFiltradas()
      .filter((c) => c.fecha.substring(0, 10) === this.fechaAgenda())
      .sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio))
  );

  // El selector de sucursal solo aporta algo si la clinica tiene mas de una.
  mostrarFiltroSucursal = computed(() => this.sucursales().length > 1);

  // Nombre de la sucursal activa en el filtro del tablero, para propagarlo
  // como filtro de texto al navegar a Citas (que filtra por nombre, no id).
  sucursalNombreFiltro = computed(() => this.sucursales().find((s) => s.id === this.sucursalFiltro())?.nombre ?? '');

  irAHoy(): void { this.fechaAgenda.set(hoyISO()); }

  // Selector de fecha de la Agenda: reemplaza el <input type="date"> nativo
  // (su calendario emergente es del navegador, no se puede marcar) por
  // app-mini-calendario-mes (ya usado en Citas > Calendario), que sí permite
  // resaltar los días con citas agendadas.
  calendarioAbierto = signal(false);
  diasConCitas = computed(() => new Set(this.citasFiltradas().map((c) => c.fecha.substring(0, 10))));

  seleccionarFechaCalendario(fecha: string): void {
    this.fechaAgenda.set(fecha);
    this.calendarioAbierto.set(false);
  }

  formatoAmPm = formatoAmPm;

  constructor(
    private pacientesSrv: PacientesService,
    private doctoresSrv: DoctoresService,
    private citasSrv: CitasService,
    private sucursalesSrv: SucursalesService,
    public auth: AuthService,
    private sanitizer: DomSanitizer
  ) {}

  puedeVerSolicitudes(): boolean {
    return this.auth.puede('solicitudes.ver');
  }

  puedeVerLaboratorio(): boolean {
    return this.auth.puede('historia_clinica.ver');
  }

  ngOnInit(): void {
    forkJoin({
      pacientes: this.pacientesSrv.listar(),
      doctores: this.doctoresSrv.listar(),
      citas: this.citasSrv.listar(),
    }).subscribe(({ pacientes, doctores, citas }) => {
      this.pacientes.set(pacientes);
      this.doctores.set(doctores);
      this.citas.set(citas);
    });

    this.sucursalesSrv.listar().subscribe((data) => this.sucursales.set(data.filter((s) => s.activo)));

    if (this.puedeVerSolicitudes()) {
      this.solicitudesSrv.listar('pendiente').subscribe({ next: (data) => this.solicitudesPendientes.set(data.length), error: () => this.solicitudesPendientes.set(null) });
    }

    if (this.puedeVerLaboratorio()) {
      this.citasSrv.listarLaboratorioPendientes().subscribe((data) => this.laboratoriosPendientes.set(data));
    }
  }

  // Formato dd/mm/aaaa, igual al que espera el filtro de fecha de Citas.
  fechaParaFiltro(iso: string): string {
    const [anio, mes, dia] = iso.substring(0, 10).split('-');
    return `${dia}/${mes}/${anio}`;
  }

  // Popup "Ubicacion de la sucursal": un mapa de Google (embebido, sin
  // API key -- mismo truco de ?output=embed que usan enlaces publicos de
  // Google Maps) mas un boton para compartir esa misma ubicacion por
  // WhatsApp con el paciente de esa cita (logica compartida con
  // citas.component.ts, ver compartirUbicacionCita.util.ts).
  citaMapaAbierta = signal<Cita | null>(null);
  urlMapaAbierta = signal<SafeResourceUrl | null>(null);

  // El embed de Google Maps sin API key solo funciona con lat/lng en la
  // URL (?q=lat,lng&output=embed) -- si el enlace guardado no trae
  // coordenadas (ej. un link corto o de busqueda por nombre), no hay
  // forma de embeberlo y se ofrece en su lugar un link a Google Maps.
  // bypassSecurityTrustResourceUrl es seguro aca: la URL la arma este
  // mismo metodo a partir de numeros ya validados por extraerLatLng(),
  // nunca de texto libre del usuario.
  //
  // Se calcula UNA sola vez al abrir el popup (no desde el template) --
  // llamarlo directamente en el template recreaba el SafeResourceUrl en
  // cada ciclo de deteccion de cambios, y Angular interpretaba eso como
  // un src nuevo cada vez, recargando el iframe sin parar (se veia como
  // un parpadeo constante del mapa).
  abrirMapaSucursal(c: Cita): void {
    this.citaMapaAbierta.set(c);
    const coords = extraerLatLng(c.sucursal_google_maps_url);
    this.urlMapaAbierta.set(
      coords ? this.sanitizer.bypassSecurityTrustResourceUrl(`https://www.google.com/maps?q=${coords[0]},${coords[1]}&z=16&output=embed`) : null
    );
  }
  cerrarMapaSucursal(): void {
    this.citaMapaAbierta.set(null);
    this.urlMapaAbierta.set(null);
  }

  puedeCompartirUbicacion = puedeCompartirUbicacionCita;
  whatsappUrlUbicacion(c: Cita): string {
    return whatsappUrlUbicacionCita(c, this.auth.empresaActiva()?.empresa_nombre);
  }
}
