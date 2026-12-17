import { Component, EventEmitter, Input, OnChanges, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Cita } from '../../../core/models/models';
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
}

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
  @Output() citaClick = new EventEmitter<{ cita: Cita; origen: HTMLElement }>();
  @Output() celdaClick = new EventEmitter<CeldaSemanaClick>();

  dias = signal<DiaSemana[]>([]);
  horas = signal<number[]>([]); // minutos desde medianoche de cada fila
  private porCelda = new Map<string, Cita[]>();
  private conteoPorDia = new Map<string, number>();

  readonly hoy = hoyISO();
  etiquetaHora = etiquetaHora;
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
    for (const lista of this.porCelda.values()) {
      lista.sort((x, y) => x.hora_inicio.localeCompare(y.hora_inicio));
    }

    // Domingo (ultimo dia) solo aparece si tiene alguna cita.
    this.dias.set(todos.filter((dia, i) => i < 6 || (this.conteoPorDia.get(dia.fecha) ?? 0) > 0));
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

  // La primera media hora de la celda que todavia no pasa: a las 10:20, la de las
  // 10:00 ofrece las 10:30. null = toda la celda ya paso y no se puede agendar.
  huecoLibre(fecha: string, minutos: number): number | null {
    return [minutos, minutos + 30].find((m) => !yaPaso(fecha, minutosAHora(m))) ?? null;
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
    const inicio = this.huecoLibre(fecha, minutos);
    if (!this.puedeCrear || inicio === null) return;
    this.celdaClick.emit({ fecha, hora_inicio: minutosAHora(inicio), hora_fin: minutosAHora(inicio + 30) });
  }
}
