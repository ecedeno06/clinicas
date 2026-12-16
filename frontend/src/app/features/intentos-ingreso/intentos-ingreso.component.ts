import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, ValidatorFn, Validators } from '@angular/forms';
import { BloqueoIntentos } from '../../core/models/models';
import { SeguridadService } from '../../core/services/seguridad.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { ToastService } from '../../core/services/toast.service';

const entero = (min: number, max: number): ValidatorFn[] => [Validators.required, Validators.min(min), Validators.max(max), Validators.pattern(/^\d+$/)];

// Limite de intentos fallidos al iniciar sesion (solo super-admin): topes,
// tiempo de bloqueo y quien esta bloqueado ahora.
@Component({
  selector: 'app-intentos-ingreso',
  standalone: true,
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './intentos-ingreso.component.html',
  styleUrl: './intentos-ingreso.component.css',
})
export class IntentosIngresoComponent implements OnInit {
  private readonly srv = inject(SeguridadService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly tipos = { clave: 'Contraseña', '2fa': 'Código de 2 pasos', conexion: 'Conexión' };

  cargando = signal(true);
  // Hasta tener los valores guardados no se muestra el formulario: los pisaria al llegar.
  listo = signal(false);
  error = signal<string | null>(null);
  guardando = signal(false);
  bloqueados = signal<BloqueoIntentos[]>([]);

  form = inject(FormBuilder).nonNullable.group({
    intentos_cuenta: [5, entero(3, 20)],
    espera_minutos: [15, entero(0, 1440)],
    intentos_cuenta_total: [20, entero(5, 200)],
    intentos_conexion: [30, entero(10, 500)],
  }, { validators: (g) => (g.value.intentos_cuenta_total < g.value.intentos_cuenta ? { orden: true } : null) });

  ngOnInit(): void { this.cargar(true); }

  // Al actualizar solo la lista no se pisa lo que se este escribiendo.
  cargar(conParametros = false): void {
    this.cargando.set(true);
    this.error.set(null);
    this.srv.intentos().subscribe({
      next: (r) => {
        if (conParametros) { this.form.reset(r.parametros); this.listo.set(true); }
        this.bloqueados.set(r.bloqueados);
        this.cargando.set(false);
      },
      error: (err) => { this.error.set(err?.error?.mensaje || 'No se pudieron cargar los intentos'); this.cargando.set(false); },
    });
  }

  guardar(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.guardando.set(true);
    this.srv.guardarIntentos(this.form.getRawValue()).subscribe({
      next: (p) => { this.guardando.set(false); this.form.reset(p); this.toast.exito('Límites de ingreso guardados.'); this.cargar(); },
      error: (err) => { this.guardando.set(false); this.toast.errorHttp(err, 'No se pudieron guardar los límites'); },
    });
  }

  async desbloquear(b: BloqueoIntentos): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Desbloquear ${b.tipo === 'conexion' ? 'la conexión' : 'a'} ${b.nombre || b.cuenta}?`,
      mensaje: 'Se borran sus intentos fallidos y podrá entrar sin esperar.',
      aceptar: 'Desbloquear',
    }))) return;
    this.srv.desbloquearIntentos(b).subscribe({
      next: () => { this.toast.exito('Desbloqueado.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo desbloquear'),
    });
  }
}
