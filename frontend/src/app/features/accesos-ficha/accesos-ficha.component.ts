import { Component, OnInit, inject, signal } from '@angular/core';
import { formatDate } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccesoFicha } from '../../core/models/models';
import { AccesosFichaService } from '../../core/services/accesosFicha.service';
import { haceDiasISO, hoyISO } from '../../core/utils/fecha.util';
import { exportarCsv } from '../../core/utils/csv.util';

const RECURSOS: Record<string, string> = {
  lista: 'Lista de pacientes',
  ficha: 'Ficha',
  historial: 'Historial de citas',
  antecedentes: 'Antecedentes',
  consulta: 'Consulta',
  signos: 'Signos vitales',
  recetas: 'Recetas',
  laboratorio: 'Laboratorio',
  mis_consultas: 'Consultas que hizo el mismo doctor',
};

// Quien vio los datos de que paciente en la clinica activa. El registro lo
// hace el backend (ver backend/src/utils/accesosFicha.js).
@Component({
  selector: 'app-accesos-ficha',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './accesos-ficha.component.html',
  styleUrl: './accesos-ficha.component.css',
})
export class AccesosFichaComponent implements OnInit {
  private readonly srv = inject(AccesosFichaService);

  readonly hoy = hoyISO();
  desde = haceDiasISO(6);
  hasta = this.hoy;
  buscar = '';

  cargando = signal(true);
  error = signal<string | null>(null);
  accesos = signal<AccesoFicha[]>([]);
  hayMas = signal(false);

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.srv.listar({ desde: this.desde, hasta: this.hasta, buscar: this.buscar.trim() }).subscribe({
      next: (r) => { this.accesos.set(r.accesos); this.hayMas.set(r.hay_mas); this.cargando.set(false); },
      error: (err) => {
        this.accesos.set([]);
        this.hayMas.set(false);
        this.error.set(err?.error?.mensaje || 'No se pudo cargar el registro');
        this.cargando.set(false);
      },
    });
  }

  fecha(a: AccesoFicha): string { return a.dia.split('-').reverse().join('/'); }
  hora(a: AccesoFicha): string {
    const h = (iso: string) => formatDate(iso, 'HH:mm', 'en-US');
    return h(a.primera) === h(a.ultima) ? h(a.primera) : `${h(a.primera)} a ${h(a.ultima)}`;
  }
  paciente(a: AccesoFicha): string {
    return a.paciente_nombre ?? (a.total ? `Lista de pacientes (${a.total})` : 'Paciente eliminado');
  }
  que(a: AccesoFicha): string {
    if (a.total && a.recursos.every((r) => r === 'mis_pacientes')) return 'Nombres y contacto de los pacientes que atiende';
    return a.total ? 'Nombres, contacto, alergias y antecedentes' : a.recursos.map((r) => RECURSOS[r] ?? r).join(', ');
  }

  exportar(): void {
    exportarCsv(`consultas_fichas_${this.desde || 'inicio'}_${this.hasta || this.hoy}`,
      ['Fecha', 'Hora', 'Quién', 'Rol', 'Paciente', 'Identificación', 'Qué vio', 'Conexión'],
      this.accesos().map((a) => [this.fecha(a), this.hora(a), a.usuario_nombre, a.rol_nombre, this.paciente(a), a.paciente_identificacion,
        this.que(a), a.conexiones.join(', ')]));
  }
}
