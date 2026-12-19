import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { TelefonoInputComponent } from '../../core/components/telefono-input/telefono-input.component';
import { ClinicaPublica, DatosSolicitud, Jornada, SolicitudesService, TEXTO_JORNADA } from '../../core/services/solicitudes.service';
import { hoyISO } from '../../core/utils/fecha.util';

const ESPERA_REENVIO_S = 60;

// Publica: una persona que no es paciente pide una cita por video o a domicilio. Confirma su
// correo con un codigo y la clinica recibe la solicitud para aceptarla o no.
@Component({
  selector: 'app-pedir-cita',
  standalone: true,
  imports: [FormsModule, TelefonoInputComponent],
  templateUrl: './pedir-cita.component.html',
  styleUrl: './pedir-cita.component.css',
})
export class PedirCitaComponent implements OnInit, OnDestroy {
  private readonly srv = inject(SolicitudesService);
  private readonly codigo = inject(ActivatedRoute).snapshot.paramMap.get('codigo') || '';

  readonly hoy = hoyISO();
  readonly jornadas = Object.entries(TEXTO_JORNADA) as [Jornada, string][];

  clinica = signal<ClinicaPublica | null>(null);
  fin = signal(''); // la pagina no esta disponible
  paso = signal<'datos' | 'codigo' | 'listo'>('datos');
  enviando = signal(false);
  error = signal('');
  aviso = signal('');

  datos: DatosSolicitud = {
    nombre: '', identificacion: '', fecha_nacimiento: '', responsable: '', telefono: '', acepta_whatsapp: true, email: '',
    especialidad_id: '', motivo: '', fecha_preferida: '', jornada: 'cualquiera', modalidad: 'virtual', direccion: '', acepta_privacidad: false, datos_sensibles: false,
  };
  clave = '';
  private id = '';

  // Segundos para poder pedir otro codigo.
  espera = signal(0);
  private readonly reloj = setInterval(() => { if (this.espera() > 0) this.espera.update((s) => s - 1); }, 1000);

  ngOnInit(): void {
    this.srv.clinica(this.codigo).subscribe({
      next: (c) => this.clinica.set(c),
      error: (err) => this.fin.set(this.mensaje(err)),
    });
  }

  ngOnDestroy(): void { clearInterval(this.reloj); }

  // Desde cuanto cuesta la consulta elegida: la tarifa mas baja de los doctores
  // de la especialidad, o de todos. null si nadie la tiene definida.
  tarifaDesde(): number | null {
    const t = this.clinica()?.tarifas?.[this.datos.modalidad];
    if (!t) return null;
    return (this.datos.especialidad_id ? t.por_especialidad[this.datos.especialidad_id] : t.desde) ?? null;
  }

  precio(n: number): string { return `$${n.toFixed(2)}`; }

  // Lo que falta para poder continuar, en palabras, en el orden del formulario.
  faltan(f: NgForm): string {
    const nombres: Record<string, string> = {
      nombre: 'el nombre completo', cedula: 'la cédula o el pasaporte', nacimiento: 'la fecha de nacimiento',
      responsable: 'la persona responsable', correo: 'el correo', telefono: 'el teléfono',
      direccion: 'la dirección o zona de la visita', motivo: 'el motivo', fecha: 'el día que prefieres',
    };
    const lista = Object.keys(nombres).filter((n) => f.controls[n]?.invalid).map((n) => nombres[n]);
    if (f.controls['privacidad']?.invalid || f.controls['sensibles']?.invalid) lista.push('marcar las dos casillas');
    return lista.length > 1 ? lista.slice(0, -1).join(', ') + ' y ' + lista.at(-1) : lista[0] ?? '';
  }

  esMenor(): boolean {
    const n = this.datos.fecha_nacimiento;
    return /^\d{4}-\d{2}-\d{2}$/.test(n) && n <= this.hoy && `${Number(n.slice(0, 4)) + 18}${n.slice(4)}` > this.hoy;
  }

  // Para corregir el correo: al enviar se crea otra solicitud, y la que nadie
  // confirmo se borra sola.
  volver(): void {
    this.error.set('');
    this.aviso.set('');
    this.paso.set('datos');
  }

  pedir(): void {
    if (this.enviando()) return;
    this.empezar();
    this.srv.pedir(this.codigo, this.datos).subscribe({
      next: (r) => {
        this.id = r.id;
        this.codigoEnviado();
        this.paso.set('codigo');
        scrollTo(0, 0);
      },
      error: (err) => this.fallar(err),
    });
  }

  reenviar(): void {
    this.empezar();
    this.srv.reenviar(this.codigo, this.id).subscribe({
      next: () => { this.codigoEnviado(); this.aviso.set('Te enviamos otro código. El anterior ya no sirve.'); },
      error: (err) => this.fallar(err),
    });
  }

  confirmar(): void {
    if (this.enviando()) return;
    this.empezar();
    this.srv.confirmar(this.codigo, this.id, this.clave).subscribe({
      next: () => { this.enviando.set(false); this.paso.set('listo'); },
      error: (err) => this.fallar(err),
    });
  }

  private codigoEnviado(): void {
    this.enviando.set(false);
    this.clave = '';
    this.espera.set(ESPERA_REENVIO_S);
  }

  private empezar(): void {
    this.enviando.set(true);
    this.error.set('');
    this.aviso.set('');
  }

  private fallar(err: any): void {
    this.enviando.set(false);
    this.error.set(this.mensaje(err));
  }

  private mensaje(err: any): string {
    return err?.error?.mensaje || 'No se pudo conectar. Revisa tu internet e inténtalo de nuevo.';
  }
}
