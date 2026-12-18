import { Component, ElementRef, EventEmitter, HostListener, Input, Output, ViewChild, computed, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Cita, Disponibilidad, Doctor } from '../../../core/models/models';
import { formatoAmPm } from '../../../core/utils/hora12.util';
import {
  RangoMin,
  asignarColumnas,
  calcularEjeHoras,
  calcularRangosBloqueados,
  colorEstadoCita,
  estadoEfectivo,
  etiquetaHora,
  horasDelEje,
  iniciales,
  minutosAHora,
  minutosDesdeMedianoche,
  posicionBloque,
  redondearInicioDisponible,
} from './calendario.util';
import { hoyISO, yaPaso } from '../../../core/utils/fecha.util';
import { ToastService } from '../../../core/services/toast.service';

export interface CeldaVaciaClick {
  doctorId: string;
  hora_inicio: string;
  hora_fin: string;
}

// Alto de cada hora en la regla vertical -- a mas alto, mas legible cada
// bloque, pero mas scroll para ver el dia completo.
const PX_POR_HORA = 96;
const PX_POR_MINUTO = PX_POR_HORA / 60;
// Duracion por defecto cuando se hace clic en una celda vacia, redondeada a
// este mismo paso.
const PASO_SLOT_MIN = 30;
// Las etiquetas de hora quedan centradas sobre su linea (translateY(-50%)
// en el CSS) -- sin este margen, la de 12:00 a.m. de arriba y la de
// 12:00 a.m. (dia siguiente) de abajo quedarian cortadas a la mitad justo
// en el borde del panel, dando la falsa impresion de que el dia empieza a
// la 1:00 a.m.
const PADDING_VERTICAL = 10;

interface BloqueCita {
  cita: Cita;
  top: number;
  height: number;
  leftPct: number;
  widthPct: number;
  color: string;
}

interface BloqueSombreado {
  top: number;
  height: number;
}

@Component({
  selector: 'app-calendario-dia',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './calendario-dia.component.html',
  styleUrl: './calendario-dia.component.css',
})
export class CalendarioDiaComponent {
  private readonly toast = inject(ToastService);

  @Input() set citas(v: Cita[]) { this._citas.set(v ?? []); }
  get citas(): Cita[] { return this._citas(); }
  // Dia mostrado: las horas que ya pasaron no admiten citas.
  @Input() fecha = hoyISO();
  @Input() set doctores(v: Doctor[]) { this._doctores.set(v ?? []); }
  get doctores(): Doctor[] { return this._doctores(); }
  // Disponibilidad de cada doctor visible para el dia mostrado (una
  // llamada por doctor, ya hecha por CitasComponent) -- se usa para
  // sombrear las horas en que no atiende y para bloquear el clic en una
  // celda vacia fuera de su horario.
  @Input() set disponibilidadPorDoctor(v: Map<string, Disponibilidad>) { this._disponibilidad.set(v ?? new Map()); }
  get disponibilidadPorDoctor(): Map<string, Disponibilidad> { return this._disponibilidad(); }
  // Sucursal elegida en el sidebar de filtros ('' = todas) -- determina
  // cual horario de sucursal del doctor aplica cuando trabaja en varias.
  @Input() set sucursalFiltro(v: string) { this._sucursalFiltro.set(v ?? ''); }
  get sucursalFiltro(): string { return this._sucursalFiltro(); }

  @Output() citaClick = new EventEmitter<{ cita: Cita; origen: HTMLElement }>();
  @Output() celdaClick = new EventEmitter<CeldaVaciaClick>();
  // Arrastrar una cita la reagenda a la hora soltada (conservando su duracion).
  // En la columna de otro doctor, solo con puedeCambiarDoctor y donde ese doctor
  // tenga libre: se emite su doctor_id (y la sucursal del bloque, si cambia).
  @Input() puedeCambiarDoctor = false;
  @Output() citaMovida = new EventEmitter<{ cita: Cita; hora_inicio: string; hora_fin: string; doctor_id?: string; sucursal_id?: string }>();

  // El eje cubre las 24 horas -- sin esto, el dia siempre abriria mostrando
  // la medianoche en vez de la hora actual. Es un setter porque el
  // contenedor solo existe cuando hay doctores que mostrar, y estos pueden
  // llegar despues de crear el componente: se posiciona una sola vez, al
  // aparecer, y las recargas siguientes respetan donde estaba el usuario.
  // setTimeout(0) espera a que el navegador ya tenga el layout real.
  private scrollContainerRef?: ElementRef<HTMLDivElement>;
  @ViewChild('scrollContainer') set scrollContainer(ref: ElementRef<HTMLDivElement> | undefined) {
    const aparecio = !!ref && ref.nativeElement !== this.scrollContainerRef?.nativeElement;
    this.scrollContainerRef = ref;
    if (aparecio) {
      setTimeout(() => {
        this.medirAlturaDisponible();
        this.scrollAHoraActual();
      });
    }
  }

  // Alto real disponible hasta el pie de pagina, medido con JS -- un
  // max-height fijo en CSS (ej. calc(100vh - 260px)) no puede acertarle al
  // espacio real porque .content es flex:1 y se estira segun el resto del
  // layout (sidebar, toolbar, etc.), dejando un hueco en blanco antes del
  // footer. null antes de medir: el CSS de respaldo se usa mientras tanto.
  alturaDisponible = signal<number | null>(null);

  // Cita que se esta arrastrando ahora mismo (null = no hay drag en curso).
  // Publico: el template lo usa para atenuar el bloque de origen y para
  // resaltar solo la columna donde SI se puede soltar.
  citaArrastrada = signal<Cita | null>(null);

  private _citas = signal<Cita[]>([]);
  private _doctores = signal<Doctor[]>([]);
  private _disponibilidad = signal<Map<string, Disponibilidad>>(new Map());
  private _sucursalFiltro = signal('');

  readonly pxPorHora = PX_POR_HORA;
  formatoAmPm = formatoAmPm;
  iniciales = iniciales;

  eje = computed(() => calcularEjeHoras(this._citas()));
  marcasHora = computed(() => horasDelEje(this.eje()));
  etiquetaHora = etiquetaHora;

  alturaTotal = computed(() => (this.eje().finMin - this.eje().inicioMin) * PX_POR_MINUTO + PADDING_VERTICAL * 2);

  // Rangos (en minutos) en que cada doctor SI atiende, segun su horario
  // configurado y la sucursal filtrada -- null significa "sin restriccion"
  // (mismo criterio que sinDisponibilidad() en citas.component.ts: un
  // doctor que nunca configuro NINGUN horario, en ninguna clinica, sigue
  // pudiendo recibir citas libremente). Si en cambio SI tiene horario
  // configurado pero en OTRA clinica (no esta), se bloquea el dia
  // completo (arreglo []): que use el horario en otro lado no dice nada
  // sobre su disponibilidad aca.
  private rangosLibresPorDoctor = computed(() => {
    const mapa = new Map<string, RangoMin[] | null>();
    const disponibilidad = this._disponibilidad();
    const sucursalFiltro = this._sucursalFiltro();
    for (const doctor of this._doctores()) {
      const disp = disponibilidad.get(doctor.id);
      if (!disp) { mapa.set(doctor.id, null); continue; }
      if (!disp.tiene_horario_configurado) {
        mapa.set(doctor.id, disp.tiene_horario_en_otra_clinica ? [] : null);
        continue;
      }
      const sucursales = sucursalFiltro ? disp.sucursales.filter((s) => s.sucursal_id === sucursalFiltro) : disp.sucursales;
      const libres = sucursales
        .filter((s) => s.atiende)
        .flatMap((s) => s.libres)
        .map((f) => ({ inicio: minutosDesdeMedianoche(f.hora_inicio), fin: minutosDesdeMedianoche(f.hora_fin) }));
      mapa.set(doctor.id, libres);
    }
    return mapa;
  });

  // Los mismos rangos libres, con la sucursal de cada uno: al pasar una cita a otro
  // doctor, toma la sucursal del bloque donde cae.
  private libresConSucursal = computed(() => {
    const mapa = new Map<string, (RangoMin & { sucursal_id: string })[] | null>();
    const sucursalFiltro = this._sucursalFiltro();
    for (const doctor of this._doctores()) {
      const disp = this._disponibilidad().get(doctor.id);
      if (!disp || !disp.tiene_horario_configurado) { mapa.set(doctor.id, disp?.tiene_horario_en_otra_clinica ? [] : null); continue; }
      mapa.set(doctor.id, disp.sucursales
        .filter((s) => s.atiende && (!sucursalFiltro || s.sucursal_id === sucursalFiltro))
        .flatMap((s) => s.libres.map((f) => ({ inicio: minutosDesdeMedianoche(f.hora_inicio), fin: minutosDesdeMedianoche(f.hora_fin), sucursal_id: s.sucursal_id }))));
    }
    return mapa;
  });

  // Lo ya registrado en la cita (historia, receta, laboratorio) es de su doctor,
  // y la de una campana la fija la campana.
  private movibleAOtroDoctor(c: Cita): boolean {
    return this.puedeCambiarDoctor && !c.campana_id && !c.tiene_historia && !c.tiene_receta && !c.tiene_laboratorio;
  }

  // Columnas donde se puede soltar la cita que se arrastra: la suya siempre, y la
  // de otro doctor si tiene algun hueco libre (aun por venir) donde quepa entera.
  columnasDestino = computed(() => {
    const c = this.citaArrastrada();
    const set = new Set<string>();
    if (!c) return set;
    set.add(c.doctor_id);
    if (!this.movibleAOtroDoctor(c)) return set;
    const dur = this.duracion(c);
    for (const d of this._doctores()) {
      if (d.id === c.doctor_id) continue;
      const libres = this.libresConSucursal().get(d.id);
      if (libres === null || libres?.some((r) => r.fin - r.inicio >= dur && !yaPaso(this.fecha, minutosAHora(r.fin - dur)))) set.add(d.id);
    }
    return set;
  });

  // Donde caeria la cita si se suelta aqui (se dibuja mientras se arrastra).
  destino = signal<{ doctorId: string; top: number; height: number; texto: string } | null>(null);

  private duracion(c: Cita): number {
    return minutosDesdeMedianoche(c.hora_fin) - minutosDesdeMedianoche(c.hora_inicio);
  }

  private minutosEn(event: DragEvent): number {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return this.eje().inicioMin + (event.clientY - rect.top - PADDING_VERTICAL) / PX_POR_MINUTO;
  }

  // Hora (y sucursal) en la columna de OTRO doctor, o null si ahi no cabe entera.
  private huecoEnOtroDoctor(c: Cita, doctorId: string, minutos: number): { inicio: number; sucursal_id?: string } | null {
    const dur = this.duracion(c);
    const libres = this.libresConSucursal().get(doctorId) ?? null;
    if (libres === null) return { inicio: Math.round(minutos / PASO_SLOT_MIN) * PASO_SLOT_MIN };
    const rango = libres.find((r) => minutos >= r.inicio && minutos < r.fin && r.fin - r.inicio >= dur);
    if (!rango) return null;
    const inicio = redondearInicioDisponible(minutos, dur, [rango], PASO_SLOT_MIN);
    if (inicio === null || inicio + dur > rango.fin) return null;
    return { inicio, sucursal_id: rango.sucursal_id };
  }

  columnas = computed(() => {
    const eje = this.eje();
    const rangosLibres = this.rangosLibresPorDoctor();
    return this._doctores().map((doctor) => {
      const citasDoctor = this._citas().filter((c) => c.doctor_id === doctor.id);
      const columnasSolape = asignarColumnas(citasDoctor);
      const bloques: BloqueCita[] = citasDoctor.map((c) => {
        const { top, height  } = posicionBloque(c.hora_inicio, c.hora_fin, eje, PX_POR_MINUTO);
        const asignada = columnasSolape.get(c.id)!;
        const widthPct = 100 / asignada.totalCols;
        return { cita: c, top: top + PADDING_VERTICAL , height, leftPct: widthPct * asignada.col, widthPct, color: colorEstadoCita(estadoEfectivo(c)) };
      });

      const libres = rangosLibres.get(doctor.id) ?? null;
      const sombreado: BloqueSombreado[] = libres === null ? [] : calcularRangosBloqueados(libres, eje.inicioMin, eje.finMin).map((r) => ({
        top: (r.inicio - eje.inicioMin) * PX_POR_MINUTO + PADDING_VERTICAL,
        height: (r.fin - r.inicio) * PX_POR_MINUTO,
      }));

      // Horas libres que aun no pasaron, unidas en tramos continuos, en verde.
      const desde = Math.max(eje.inicioMin, this.minutoActualOPasado());
      const disponible: BloqueSombreado[] = [];
      for (const r of [...(libres ?? [])].sort((a, b) => a.inicio - b.inicio)) {
        const ini = Math.max(r.inicio, desde), fin = Math.min(r.fin, eje.finMin);
        if (fin <= ini) continue;
        const ultimo = disponible[disponible.length - 1];
        const top = (ini - eje.inicioMin) * PX_POR_MINUTO + PADDING_VERTICAL;
        if (ultimo && Math.abs(ultimo.top + ultimo.height - top) < 0.5) ultimo.height += (fin - ini) * PX_POR_MINUTO;
        else disponible.push({ top, height: (fin - ini) * PX_POR_MINUTO });
      }

      return { doctor, bloques, sombreado, disponible };
    });
  });

  // Minuto desde el que una hora aun no ha pasado (0 = dia futuro, todo el dia = dia pasado).
  private minutoActualOPasado(): number {
    if (this.fecha < hoyISO()) return 24 * 60;
    if (this.fecha > hoyISO()) return 0;
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  // Alto de la franja que ya paso: nada, hasta la hora actual, o el dia entero.
  altoPasado(): number {
    const { inicioMin, finMin } = this.eje();
    const d = new Date();
    const hasta = this.fecha < hoyISO() ? finMin : this.fecha > hoyISO() ? inicioMin : d.getHours() * 60 + d.getMinutes();
    return Math.max(0, Math.min(hasta, finMin) - inicioMin) * PX_POR_MINUTO;
  }

  topDeMarca(minutos: number): number {
    return (minutos - this.eje().inicioMin) * PX_POR_MINUTO + PADDING_VERTICAL;
  }

  onCitaClick(cita: Cita, event: MouseEvent): void {
    event.stopPropagation();
    this.citaClick.emit({ cita, origen: event.currentTarget as HTMLElement });
  }

  // Las horas libres tampoco incluyen las que ya pasaron: se dice cual de las dos es.
  private motivoNoDisponible(minutos: number): string {
    return yaPaso(this.fecha, minutosAHora(Math.floor(minutos)))
      ? 'Esa hora ya pasó: elige una más adelante.'
      : 'Este doctor no atiende en este horario segun su horario configurado.';
  }

  onCeldaVaciaClick(doctorId: string, event: MouseEvent): void {
    const col = event.currentTarget as HTMLElement;
    const rect = col.getBoundingClientRect();
    const offsetY = event.clientY - rect.top - PADDING_VERTICAL;
    const minutosClickeados = this.eje().inicioMin + offsetY / PX_POR_MINUTO;

    // No se ofrece crear una cita "rapida" haciendo clic fuera del horario
    // configurado del doctor -- sigue estando disponible el boton general
    // "+ Nuevo", donde se puede marcar Urgencia para saltarse esta regla,
    // igual que en el formulario completo (ver sinDisponibilidad()).
    const libres = this.rangosLibresPorDoctor().get(doctorId) ?? null;
    const inicioRedondeado = redondearInicioDisponible(minutosClickeados, PASO_SLOT_MIN, libres, PASO_SLOT_MIN);
    if (inicioRedondeado === null) {
      this.toast.advertencia(this.motivoNoDisponible(minutosClickeados));
      return;
    }

    if (yaPaso(this.fecha, minutosAHora(inicioRedondeado))) {
      this.toast.advertencia('Esa hora ya pasó: elige una más adelante.');
      return;
    }

    const fin = inicioRedondeado + PASO_SLOT_MIN;
    this.celdaClick.emit({ doctorId, hora_inicio: minutosAHora(inicioRedondeado), hora_fin: minutosAHora(fin) });
  }

  // Solo tiene sentido reagendar arrastrando una cita que todavia esta por
  // suceder -- una ya atendida/cancelada/no_asistio es historial, no se
  // deberia poder "mover" (el formulario de Editar completo es aparte y
  // no pasa por aca). El [attr.draggable] del template ya usa esto para
  // que el navegador ni siquiera inicie el drag; este chequeo es defensa
  // en profundidad por si acaso.
  esMovible(cita: Cita): boolean {
    return cita.estado === 'pendiente' || cita.estado === 'reagendar';
  }

  onCitaDragStart(cita: Cita, event: DragEvent): void {
    if (!this.esMovible(cita)) { event.preventDefault(); return; }
    this.citaArrastrada.set(cita);
    event.dataTransfer?.setData('text/plain', cita.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  // Tambien se limpia aca (no solo en el drop): si se suelta fuera de
  // cualquier columna valida (ej. fuera del calendario), el navegador
  // nunca dispara "drop", solo "dragend".
  onCitaDragEnd(): void {
    this.citaArrastrada.set(null);
    this.destino.set(null);
  }

  // Solo permite el drop (preventDefault) si la columna es la del MISMO
  // doctor de la cita arrastrada -- de lo contrario el navegador muestra el
  // cursor de "no permitido" y drop() nunca llega a dispararse ahi.
  onColumnaDragOver(doctorId: string, event: DragEvent): void {
    const c = this.citaArrastrada();
    if (!c || !this.columnasDestino().has(doctorId)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (doctorId === c.doctor_id) { if (this.destino()) this.destino.set(null); return; }
    const hueco = this.huecoEnOtroDoctor(c, doctorId, this.minutosEn(event));
    if (!hueco || yaPaso(this.fecha, minutosAHora(hueco.inicio))) { if (this.destino()) this.destino.set(null); return; }
    const top = (hueco.inicio - this.eje().inicioMin) * PX_POR_MINUTO + PADDING_VERTICAL;
    if (this.destino()?.doctorId === doctorId && this.destino()?.top === top) return;
    this.destino.set({ doctorId, top, height: this.duracion(c) * PX_POR_MINUTO,
      texto: `${formatoAmPm(minutosAHora(hueco.inicio))} - ${formatoAmPm(minutosAHora(hueco.inicio + this.duracion(c)))}` });
  }

  onColumnaDrop(doctorId: string, event: DragEvent): void {
    event.preventDefault();
    const cita = this.citaArrastrada();
    const recibe = this.columnasDestino().has(doctorId);
    this.citaArrastrada.set(null);
    this.destino.set(null);
    if (!cita || !recibe) return;
    if (cita.doctor_id !== doctorId) {
      const minutos = this.minutosEn(event);
      const hueco = this.huecoEnOtroDoctor(cita, doctorId, minutos);
      if (!hueco) { setTimeout(() => this.toast.advertencia('Ese doctor no tiene libre a esa hora el tiempo que dura la cita.')); return; }
      if (yaPaso(this.fecha, minutosAHora(hueco.inicio))) { setTimeout(() => this.toast.advertencia('Esa hora ya pasó: elige una más adelante.')); return; }
      this.citaMovida.emit({
        cita, doctor_id: doctorId, hora_inicio: minutosAHora(hueco.inicio), hora_fin: minutosAHora(hueco.inicio + this.duracion(cita)),
        ...(hueco.sucursal_id && hueco.sucursal_id !== cita.sucursal_id ? { sucursal_id: hueco.sucursal_id } : {}),
      });
      return;
    }

    const col = event.currentTarget as HTMLElement;
    const rect = col.getBoundingClientRect();
    const offsetY = event.clientY - rect.top - PADDING_VERTICAL;
    const minutosSoltado = this.eje().inicioMin + offsetY / PX_POR_MINUTO;
    const duracionMin = minutosDesdeMedianoche(cita.hora_fin) - minutosDesdeMedianoche(cita.hora_inicio);

    const libres = this.rangosLibresPorDoctor().get(doctorId) ?? null;
    const inicioRedondeado = redondearInicioDisponible(minutosSoltado, duracionMin, libres, PASO_SLOT_MIN);
    if (inicioRedondeado === null) {
      // setTimeout: un alert() disparado en sincrono dentro del handler
      // nativo de "drop" puede quedar silenciado por el navegador (nunca se
      // muestra) porque todavia esta cerrando la operacion de drag-and-drop
      // -- diferirlo al siguiente tick asegura que si se vea, en vez de que
      // la cita solo "regrese" a su lugar sin ninguna explicacion.
      setTimeout(() => this.toast.advertencia(this.motivoNoDisponible(minutosSoltado)));
      return;
    }

    if (inicioRedondeado === minutosDesdeMedianoche(cita.hora_inicio)) return; // solto en el mismo lugar

    if (yaPaso(this.fecha, minutosAHora(inicioRedondeado))) {
      setTimeout(() => this.toast.advertencia('Esa hora ya pasó: elige una más adelante.'));
      return;
    }

    const fin = inicioRedondeado + duracionMin;
    this.citaMovida.emit({ cita, hora_inicio: minutosAHora(inicioRedondeado), hora_fin: minutosAHora(fin) });
  }

  @HostListener('window:resize')
  onResize(): void {
    this.medirAlturaDisponible();
  }

  // Mide cuanto espacio vertical real queda desde el contenedor hasta el
  // pie de pagina, en vez de adivinarlo con un calc(100vh - Npx) fijo en
  // CSS -- ese numero fijo no puede acertarle porque .content es flex:1 y
  // su alto real depende del resto del layout de esta pagina puntual.
  private medirAlturaDisponible(): void {
    const contenedor = this.scrollContainerRef?.nativeElement;
    if (!contenedor) return;
    const MARGEN_INFERIOR = 24;
    const top = contenedor.getBoundingClientRect().top;
    this.alturaDisponible.set(Math.max(300, window.innerHeight - top - MARGEN_INFERIOR));
  }

  // Publico: el boton "Hoy" de CitasComponent tambien lo usa.
  scrollAHoraActual(): void {
    const contenedor = this.scrollContainerRef?.nativeElement;
    if (!contenedor) return;
    const ahora = new Date();
    const minutosAhora = ahora.getHours() * 60 + ahora.getMinutes();
    contenedor.scrollTop = Math.max(0, (minutosAhora - this.eje().inicioMin) * PX_POR_MINUTO + PADDING_VERTICAL);
  }
}
