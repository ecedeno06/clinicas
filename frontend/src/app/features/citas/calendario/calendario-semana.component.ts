import { Component, EventEmitter, HostListener, Input, OnChanges, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Cita } from '../../../core/models/models';
import { BloqueClinica } from '../../../core/services/doctores.service';
import { hoyISO, yaPaso } from '../../../core/utils/fecha.util';
import { formatoAmPm } from '../../../core/utils/hora12.util';
import { colorEstadoCita, estadoEfectivo, etiquetaHora, minutosDesdeMedianoche, minutosAHora } from './calendario.util';

export interface DiaSemana {
  fecha: string; // YYYY-MM-DD
  nombre: string; // Lun, Mar...
  numero: number;
}

export interface CeldaSemanaClick {
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  // La del bloque en que cae, si hay horario que mirar.
  sucursal_id?: string;
}

// Bloque de horario de alguno de los doctores a la vista, en minutos.
export interface BloqueSemana {
  dia: number; // 0=domingo
  inicio: number;
  fin: number;
  sucursal_id: string;
}

// doctor_id / sucursal_id solo si la cita pasa a otro doctor (y a otra sucursal).
export interface CitaMovida { cita: Cita; fecha: string; hora_inicio: string; hora_fin: string; doctor_id?: string; sucursal_id?: string; }

interface Hueco { inicio: number; doctor_id: string; sucursal_id?: string; }

const NOMBRES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

// Vista Semana: filas de una hora, una columna por dia (Lun-Sab; Domingo
// solo si tiene citas). A diferencia de la vista Dia, no separa por
// doctor -- cada tarjeta dice el doctor. El clic en una tarjeta abre el
// mismo popover de detalle; el clic en una celda vacia abre Nueva cita
// con fecha y hora precargadas.
@Component({
  selector: 'app-calendario-semana',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './calendario-semana.component.html',
  styleUrl: './calendario-semana.component.css',
})
export class CalendarioSemanaComponent implements OnChanges {
  @Input() citas: Cita[] = [];
  @Input() lunes = hoyISO();
  @Input() puedeCrear = false;
  // Solo se ofrecen las horas de estos bloques. null = sin restriccion (alguno de los
  // doctores a la vista no tiene horario configurado).
  @Input() bloques: BloqueSemana[] | null = null;
  // Arrastrar una cita a otro hueco: se valida con el horario de SU doctor y su
  // sucursal, no con el de todos los que estan a la vista.
  @Input() puedeMover = false;
  @Input() horarios: BloqueClinica[] | null = null;
  // Los doctores a la vista: el tooltip de cada celda dice cuales atienden ahi, y
  // con puedeCambiarDoctor una cita puede caer en el hueco de otro de ellos.
  @Input() doctores: { id: string; nombre: string }[] = [];
  @Input() puedeCambiarDoctor = false;
  @Output() citaMovida = new EventEmitter<CitaMovida>();
  // Avisa al padre que hay una cita en el aire, para que sus flechas cambien de semana.
  @Output() arrastrando = new EventEmitter<boolean>();
  @Output() citaClick = new EventEmitter<{ cita: Cita; origen: HTMLElement }>();
  @Output() celdaClick = new EventEmitter<CeldaSemanaClick>();

  dias = signal<DiaSemana[]>([]);
  horas = signal<number[]>([]); // minutos desde medianoche de cada fila
  private porCelda = new Map<string, Cita[]>();
  private conteoPorDia = new Map<string, number>();

  readonly hoy = hoyISO();
  etiquetaHora = etiquetaHora;
  minutosAHora = minutosAHora;
  colorEstadoCita = colorEstadoCita;
  estadoEfectivo = estadoEfectivo;
  formatoAmPm = formatoAmPm;

  ngOnChanges(): void {
    const [a, m, d] = this.lunes.split('-').map(Number);
    const todos: DiaSemana[] = [];
    for (let i = 0; i < 7; i++) {
      const f = new Date(a, m - 1, d + i);
      const iso = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
      todos.push({ fecha: iso, nombre: NOMBRES[f.getDay()], numero: f.getDate() });
    }

    this.porCelda.clear();
    this.conteoPorDia.clear();
    let minHora = 8;
    let maxHora = 17; // ultima fila (inclusive): 8:00 a.m. a 5:00 p.m. por defecto
    for (const c of this.citas) {
      const fecha = c.fecha.substring(0, 10);
      const hora = Math.floor(minutosDesdeMedianoche(c.hora_inicio) / 60);
      const finMin = minutosDesdeMedianoche(c.hora_fin);
      minHora = Math.min(minHora, hora);
      maxHora = Math.max(maxHora, Math.ceil(finMin / 60) - 1, hora);
      const clave = `${fecha}|${hora}`;
      const lista = this.porCelda.get(clave) ?? [];
      lista.push(c);
      this.porCelda.set(clave, lista);
      this.conteoPorDia.set(fecha, (this.conteoPorDia.get(fecha) ?? 0) + 1);
    }
    for (const b of this.bloques ?? []) {
      minHora = Math.min(minHora, Math.floor(b.inicio / 60));
      maxHora = Math.max(maxHora, Math.ceil(b.fin / 60) - 1);
    }
    for (const lista of this.porCelda.values()) {
      lista.sort((x, y) => x.hora_inicio.localeCompare(y.hora_inicio));
    }

    // Domingo (ultimo dia) solo aparece si tiene alguna cita o se atiende.
    const atiendeDomingo = !!this.bloques?.some((b) => b.dia === 0);
    this.dias.set(todos.filter((dia, i) => i < 6 || atiendeDomingo || (this.conteoPorDia.get(dia.fecha) ?? 0) > 0));
    const filas: number[] = [];
    for (let h = minHora; h <= Math.min(maxHora, 23); h++) filas.push(h * 60);
    this.horas.set(filas);
  }

  citasEn(fecha: string, minutos: number): Cita[] {
    return this.porCelda.get(`${fecha}|${minutos / 60}`) ?? [];
  }

  conteo(fecha: string): number {
    return this.conteoPorDia.get(fecha) ?? 0;
  }

  // La primera media hora de la celda que todavia no pasa y en la que se atiende:
  // a las 10:20, la de las 10:00 ofrece las 10:30. null = no se puede agendar.
  huecoLibre(fecha: string, minutos: number): number | null {
    return [0, 30, 15, 45].map((m) => minutos + m)
      .find((m) => !yaPaso(fecha, minutosAHora(m)) && (!this.bloques || !!this.bloqueDe(fecha, m))) ?? null;
  }

  // ---------- Arrastrar una cita ----------
  arrastrada = signal<Cita | null>(null);
  // Celda bajo el cursor ('fecha|minutos') y la hora que tomaria ahi.
  destino = signal<{ celda: string; hueco: Hueco } | null>(null);

  // Solo lo que esta por suceder; la fecha de una cita de campana la fija la campana.
  esMovible(c: Cita): boolean {
    return this.puedeMover && !c.campana_id && (c.estado === 'pendiente' || c.estado === 'reagendar');
  }

  alArrastrar(c: Cita, ev: DragEvent): void {
    if (!this.esMovible(c)) { ev.preventDefault(); return; }
    this.arrastrada.set(c);
    this.arrastrando.emit(true);
    ev.dataTransfer?.setData('text/plain', c.id);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
  }

  alTerminar(): void {
    if (this.arrastrada()) this.arrastrando.emit(false);
    this.arrastrada.set(null);
    this.destino.set(null);
  }

  // Si se cambio de semana arrastrando, la tarjeta de origen ya no esta y su dragend
  // no llega. Mientras se arrastra no hay mousemove: el primero marca que termino.
  @HostListener('document:mousemove')
  alMoverRaton(): void {
    if (this.arrastrada()) this.alTerminar();
  }

  // Hora que se puede agendar y sin citas: se pinta de verde. Sin horario, nada.
  // Una cita de media hora no apaga toda la hora: sigue libre mientras algun doctor
  // a la vista tenga ahi media hora sin citas.
  libre(fecha: string, minutos: number): boolean {
    if (!this.bloques || this.huecoLibre(fecha, minutos) === null) return false;
    return this.conHorarios() ? this.primerEspacio(fecha, minutos) !== null : !this.citasEn(fecha, minutos).length;
  }

  private conHorarios(): boolean {
    return !!this.horarios && this.doctores.length > 0;
  }

  // Primera media hora de la celda, aun por venir, en que algun doctor a la vista
  // atiende y no tiene cita.
  private primerEspacio(fecha: string, minutos: number): number | null {
    return [0, 30, 15, 45].map((m) => minutos + m).find((i) => !yaPaso(fecha, minutosAHora(i))
      && this.doctores.some((d) => this.bloquesDoctor(d.id, fecha).some((b) => b.inicio <= i && i + 30 <= b.fin) && !this.ocupado(d.id, fecha, i, i + 30))) ?? null;
  }

  // Hora (y doctor) en que la cita arrastrada cabe en esa celda, o null. Sobre la
  // mitad de abajo se prefiere la media hora. Primero con su doctor; si no cabe y
  // se puede, con otro de los que estan a la vista y tienen ahi espacio.
  huecoPara(fecha: string, minutos: number, abajo = false): Hueco | null {
    const c = this.arrastrada();
    if (!c) return null;
    const duracion = minutosDesdeMedianoche(c.hora_fin) - minutosDesdeMedianoche(c.hora_inicio);
    const inicios = (abajo ? [30, 0, 45, 15] : [0, 30, 15, 45]).map((m) => minutos + m);
    const propio = inicios.find((m) => this.cabe(c, fecha, m, m + duracion));
    if (propio !== undefined) return { inicio: propio, doctor_id: c.doctor_id };
    if (!this.puedeCambiarDoctor || !this.movibleAOtroDoctor(c)) return null;
    for (const inicio of inicios) {
      for (const d of this.doctores) {
        if (d.id === c.doctor_id) continue;
        const sucursal = this.huecoDeOtro(d.id, fecha, inicio, inicio + duracion, c.id);
        if (sucursal) return { inicio, doctor_id: d.id, sucursal_id: sucursal };
      }
    }
    return null;
  }

  // Lo ya registrado en la cita (historia, receta, laboratorio) es de su doctor,
  // y la de una campana la fija la campana.
  private movibleAOtroDoctor(c: Cita): boolean {
    return !c.campana_id && !c.tiene_historia && !c.tiene_receta && !c.tiene_laboratorio;
  }

  // Sucursal del bloque de ese doctor donde cabe [inicio, fin) sin choques, o null.
  private huecoDeOtro(doctorId: string, fecha: string, inicio: number, fin: number, excluir?: string): string | null {
    if (fin > 24 * 60 || yaPaso(fecha, minutosAHora(inicio)) || this.ocupado(doctorId, fecha, inicio, fin, excluir)) return null;
    return this.bloquesDoctor(doctorId, fecha).find((b) => b.inicio <= inicio && fin <= b.fin)?.sucursal_id ?? null;
  }

  private bloquesDoctor(doctorId: string, fecha: string): { inicio: number; fin: number; sucursal_id: string }[] {
    const dia = this.diaSemana(fecha);
    return (this.horarios ?? [])
      .filter((h) => h.doctor_id === doctorId && h.dia_semana === dia && h.hora_inicio && h.hora_fin && h.sucursal_id)
      .map((h) => ({ inicio: minutosDesdeMedianoche(h.hora_inicio!), fin: minutosDesdeMedianoche(h.hora_fin!), sucursal_id: h.sucursal_id! }));
  }

  private ocupado(doctorId: string, fecha: string, inicio: number, fin: number, excluir?: string): boolean {
    return this.citas.some((o) => o.id !== excluir && o.doctor_id === doctorId && o.estado !== 'cancelada'
      && o.fecha.substring(0, 10) === fecha && minutosDesdeMedianoche(o.hora_inicio) < fin && minutosDesdeMedianoche(o.hora_fin) > inicio);
  }

  // Tooltip de la celda: que doctores atienden en esa hora y si les queda espacio.
  tooltip(fecha: string, minutos: number): string {
    if (yaPaso(fecha, minutosAHora(minutos + 30))) return 'Esta hora ya pasó';
    const lineas = this.doctores.flatMap((d) => {
      const bloques = this.bloquesDoctor(d.id, fecha).filter((b) => b.inicio < minutos + 60 && b.fin > minutos);
      if (!bloques.length) return [];
      const libre = [0, 15, 30, 45].map((m) => minutos + m)
        .some((i) => bloques.some((b) => b.inicio <= i && i + 30 <= b.fin) && !yaPaso(fecha, minutosAHora(i)) && !this.ocupado(d.id, fecha, i, i + 30));
      return [`${d.nombre}: ${libre ? 'tiene espacio' : 'sin espacio'}`];
    });
    return lineas.length ? `Atienden a esta hora:\n${lineas.join('\n')}` : 'Fuera del horario de atención';
  }

  // Texto de la pildora donde caeria: la hora, y el doctor si es otro.
  textoDestino(h: Hueco): string {
    const hora = formatoAmPm(minutosAHora(h.inicio));
    return h.doctor_id === this.arrastrada()?.doctor_id ? hora : `${hora} · ${this.doctores.find((d) => d.id === h.doctor_id)?.nombre ?? 'otro doctor'}`;
  }

  private cabe(c: Cita, fecha: string, inicio: number, fin: number): boolean {
    if (fin > 24 * 60 || yaPaso(fecha, minutosAHora(inicio))) return false;
    if (c.es_urgencia) return true; // no depende del horario del doctor
    const ocupado = this.citas.some((o) => o.id !== c.id && o.doctor_id === c.doctor_id && o.estado !== 'cancelada'
      && o.fecha.substring(0, 10) === fecha && minutosDesdeMedianoche(o.hora_inicio) < fin && minutosDesdeMedianoche(o.hora_fin) > inicio);
    if (ocupado) return false;
    const suyos = this.horarios?.filter((h) => h.doctor_id === c.doctor_id) ?? [];
    return !suyos.length || suyos.some((h) => h.sucursal_id === c.sucursal_id && h.dia_semana === this.diaSemana(fecha)
      && minutosDesdeMedianoche(h.hora_inicio!) <= inicio && fin <= minutosDesdeMedianoche(h.hora_fin!));
  }

  alPasarSobre(fecha: string, minutos: number, ev: DragEvent): void {
    if (!this.arrastrada()) return;
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const hueco = this.huecoPara(fecha, minutos, ev.clientY > r.top + r.height / 2);
    if (hueco === null) { this.destino.set(null); return; }
    ev.preventDefault(); // sin esto el navegador no deja soltar
    const celda = `${fecha}|${minutos}`;
    const d = this.destino();
    if (d?.celda !== celda || d.hueco.inicio !== hueco.inicio || d.hueco.doctor_id !== hueco.doctor_id) this.destino.set({ celda, hueco });
  }

  alSoltar(fecha: string, ev: DragEvent): void {
    ev.preventDefault();
    const cita = this.arrastrada();
    const hueco = this.destino()?.hueco;
    this.alTerminar();
    if (!cita || !hueco) return;
    const { inicio } = hueco;
    const antes = minutosDesdeMedianoche(cita.hora_inicio);
    const otroDoctor = hueco.doctor_id !== cita.doctor_id;
    if (!otroDoctor && fecha === cita.fecha.substring(0, 10) && inicio === antes) return;
    this.citaMovida.emit({
      cita, fecha, hora_inicio: minutosAHora(inicio), hora_fin: minutosAHora(inicio + minutosDesdeMedianoche(cita.hora_fin) - antes),
      ...(otroDoctor ? { doctor_id: hueco.doctor_id } : {}),
      ...(otroDoctor && hueco.sucursal_id && hueco.sucursal_id !== cita.sucursal_id ? { sucursal_id: hueco.sucursal_id } : {}),
    });
  }

  private diaSemana(fecha: string): number {
    const [a, m, d] = fecha.split('-').map(Number);
    return new Date(a, m - 1, d).getDay();
  }

  private bloqueDe(fecha: string, minutos: number): BloqueSemana | undefined {
    const dia = this.diaSemana(fecha);
    return this.bloques?.find((b) => b.dia === dia && b.inicio <= minutos && minutos + 30 <= b.fin);
  }

  motivoCerrada(fecha: string, minutos: number): string {
    return yaPaso(fecha, minutosAHora(minutos + 30)) ? 'Esta hora ya pasó' : 'Fuera del horario de atención';
  }

  apellidoDoctor(nombre: string | undefined): string {
    const partes = (nombre || '').trim().split(/\s+/);
    return partes.length > 1 ? partes[partes.length - 1] : partes[0] ?? '';
  }

  clicCita(cita: Cita, ev: MouseEvent): void {
    ev.stopPropagation();
    this.citaClick.emit({ cita, origen: ev.currentTarget as HTMLElement });
  }

  clicCelda(fecha: string, minutos: number): void {
    // Con horarios, la media hora que de verdad queda libre (12:30 si a las 12:00 ya hay cita).
    const inicio = (this.conHorarios() ? this.primerEspacio(fecha, minutos) : null) ?? this.huecoLibre(fecha, minutos);
    if (!this.puedeCrear || inicio === null) return;
    this.celdaClick.emit({ fecha, hora_inicio: minutosAHora(inicio), hora_fin: minutosAHora(inicio + 30), sucursal_id: this.bloqueDe(fecha, inicio)?.sucursal_id });
  }
}
