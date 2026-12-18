import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { hoyISO } from '../../../core/utils/fecha.util';
import { DiaGrillaMes, generarGrillaMes } from './calendario.util';

const NOMBRES_MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const NOMBRES_DIA_CORTO = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];

@Component({
  selector: 'app-mini-calendario-mes',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './mini-calendario-mes.component.html',
  styleUrl: './mini-calendario-mes.component.css',
})
export class MiniCalendarioMesComponent implements OnChanges {
  @Input() fechaSeleccionada = hoyISO();
  @Input() diasConCitas: ReadonlySet<string> = new Set();
  // Vista Semana: rango (YYYY-MM-DD, inclusive) a resaltar como banda.
  @Input() rangoDesde: string | null = null;
  @Input() rangoHasta: string | null = null;
  // Formulario de cita: fecha fijada por una campana (se puede mirar otros
  // meses, pero no elegir dia).
  @Input() deshabilitado = false;
  // Los dias anteriores a este no se pueden elegir.
  @Input() minimo = '';
  // Dias de la semana (0 = domingo) en que atiende el doctor elegido; el resto
  // no se puede elegir. null = sin restriccion.
  @Input() diasAtencion: ReadonlySet<number> | null = null;
  // Celdas bajas y sin las semanas finales que son enteras del mes siguiente.
  @Input() compacto = false;
  @Output() fechaElegida = new EventEmitter<string>();

  readonly nombresDia = NOMBRES_DIA_CORTO;

  private anioVisible: number;
  private mesVisible: number; // 0-11

  constructor() {
    const [anio, mes] = this.fechaSeleccionada.split('-').map(Number);
    this.anioVisible = anio;
    this.mesVisible = mes - 1;
  }

  grilla = signal<DiaGrillaMes[]>([]);
  tituloMes = signal('');

  // Cada vez que el padre cambia la fecha (boton "Hoy", flechas de dia, o
  // el propio clic en este mini-calendario) el mes visible se realinea con
  // ella -- pero navegar de mes con mesAnterior()/mesSiguiente() sin elegir
  // un dia no dispara esto (fechaSeleccionada no cambia), asi que se puede
  // explorar otros meses sin mover todavia el calendario principal.
  ngOnChanges(changes: SimpleChanges): void {
    if (changes['fechaSeleccionada']) {
      const [anio, mes] = this.fechaSeleccionada.split('-').map(Number);
      this.anioVisible = anio;
      this.mesVisible = mes - 1;
    }
    this.recalcular();
  }

  private recalcular(): void {
    const dias = generarGrillaMes(this.anioVisible, this.mesVisible);
    while (this.compacto && dias.slice(-7).every((d) => !d.enMes)) dias.splice(-7);
    this.grilla.set(dias);
    this.tituloMes.set(`${NOMBRES_MES[this.mesVisible]} ${this.anioVisible}`);
  }

  mesAnterior(): void {
    this.mesVisible -= 1;
    if (this.mesVisible < 0) { this.mesVisible = 11; this.anioVisible -= 1; }
    this.recalcular();
  }

  mesSiguiente(): void {
    this.mesVisible += 1;
    if (this.mesVisible > 11) { this.mesVisible = 0; this.anioVisible += 1; }
    this.recalcular();
  }

  esHoy(fecha: string): boolean {
    return fecha === hoyISO();
  }

  enRango(fecha: string): boolean {
    return !!this.rangoDesde && !!this.rangoHasta && fecha >= this.rangoDesde && fecha <= this.rangoHasta;
  }

  sinAtencion(fecha: string): boolean {
    return !!this.diasAtencion && !this.diasAtencion.has(new Date(fecha + 'T12:00:00').getDay());
  }

  tieneCitas(fecha: string): boolean {
    return this.diasConCitas.has(fecha);
  }

  elegir(fecha: string): void {
    this.fechaElegida.emit(fecha);
  }

  diaDeMes(fecha: string): number {
    return Number(fecha.substring(8, 10));
  }
}
