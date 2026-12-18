import { AfterViewInit, Component, ElementRef, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MiConsulta, MiPaciente } from '../../../core/models/models';
import { DoctoresService } from '../../../core/services/doctores.service';
import { formatoAmPm } from '../../../core/utils/hora12.util';

// Lo que el propio doctor atendio a un paciente, en todas sus clinicas. Solo lectura.
@Component({
  selector: 'app-mi-historial',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './mi-historial.component.html',
  styleUrl: './mi-historial.component.css',
})
export class MiHistorialComponent implements OnInit, AfterViewInit {
  private readonly srv = inject(DoctoresService);
  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');

  paciente = input.required<MiPaciente>();
  cerrar = output<void>();

  consultas = signal<MiConsulta[] | null>(null);
  error = signal('');
  clinica = signal('');

  clinicas = computed(() => [...new Map((this.consultas() ?? []).map((c) => [c.empresa_id, c.empresa_nombre]))].map(([id, nombre]) => ({ id, nombre })));
  visibles = computed(() => (this.consultas() ?? []).filter((c) => !this.clinica() || c.empresa_id === this.clinica()));

  ngOnInit(): void { this.cargar(); }
  ngAfterViewInit(): void { this.dialogo().nativeElement.showModal(); }

  cargar(): void {
    this.error.set('');
    this.srv.miHistorial(this.paciente().id).subscribe({
      next: (data) => this.consultas.set(data),
      error: (err) => this.error.set(err?.error?.mensaje || 'No se pudo cargar el historial.'),
    });
  }

  // close() antes de quitarlo de la pagina: devuelve el foco al boton que lo abrio.
  salir(): void {
    this.dialogo().nativeElement.close();
    this.cerrar.emit();
  }

  fecha(c: MiConsulta): string { return c.cuando.substring(0, 10).split('-').reverse().join('/') + ', ' + formatoAmPm(c.cuando.substring(11)); }

  signos(c: MiConsulta): string {
    const s = c.signos;
    if (!s) return '';
    return [
      s.presion_sistolica && s.presion_diastolica && `Presión ${s.presion_sistolica}/${s.presion_diastolica}`,
      s.temperatura && `${s.temperatura} °C`, s.peso && `${s.peso} kg`, s.talla && `${s.talla} cm`, s.imc && `IMC ${s.imc}`, s.glucosa && `Glucosa ${s.glucosa} mg/dL`,
    ].filter(Boolean).join(' · ');
  }

  detalle(...partes: (string | null | undefined)[]): string { return partes.filter(Boolean).join(' · '); }
}
