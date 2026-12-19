import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { Coincidencia, EstadoSolicitud, PaginaSolicitud, SolicitudCita, SolicitudesService, TEXTO_JORNADA, TEXTO_MODALIDAD } from '../../core/services/solicitudes.service';
import { ToastService } from '../../core/services/toast.service';
import { formatoAmPm } from '../../core/utils/hora12.util';
import { formatoFechaCorta, generarPdf } from '../../core/utils/pdf.util';

const PESTANAS: { estado: EstadoSolicitud; titulo: string; vacio: string }[] = [
  { estado: 'pendiente', titulo: 'Pendientes', vacio: 'No hay solicitudes por atender.' },
  { estado: 'aceptada', titulo: 'Aceptadas', vacio: 'Todavía no se ha aceptado ninguna.' },
  { estado: 'rechazada', titulo: 'Rechazadas', vacio: 'No se ha rechazado ninguna.' },
];

// Citas por video o a domicilio que piden personas que no son pacientes, desde la pagina
// publica de la clinica (features/pedir-cita). Aceptar prepara la ficha y sigue
// en el formulario de Nueva cita, ya lleno.
@Component({
  selector: 'app-solicitudes',
  standalone: true,
  imports: [DatePipe, RouterLink],
  templateUrl: './solicitudes.component.html',
  styleUrl: './solicitudes.component.css',
})
export class SolicitudesComponent implements OnInit {
  private readonly srv = inject(SolicitudesService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);

  readonly pestanas = PESTANAS;
  readonly jornada = TEXTO_JORNADA;
  readonly modalidad = TEXTO_MODALIDAD;
  readonly fecha = formatoFechaCorta;
  readonly hora = formatoAmPm;

  estado = signal<EstadoSolicitud>('pendiente');
  lista = signal<SolicitudCita[]>([]);
  cargando = signal(true);
  error = signal('');
  ocupado = signal(false);
  pagina = signal<PaginaSolicitud | null>(null);
  // Ficha elegida por solicitud; '' = crear una nueva, undefined = falta elegir.
  elegida = signal<Record<string, string | undefined>>({});

  ngOnInit(): void {
    this.cargar();
    this.srv.pagina().subscribe({
      next: (p) => this.pagina.set(p),
      error: (err) => this.toast.errorHttp(err, 'No se pudo cargar el enlace de la clínica'),
    });
  }

  ver(estado: EstadoSolicitud): void {
    this.estado.set(estado);
    this.lista.set([]);
    this.cargar();
  }

  cargar(): void {
    const estado = this.estado();
    this.cargando.set(true);
    this.error.set('');
    this.srv.listar(estado).subscribe({
      next: (l) => {
        if (estado !== this.estado()) return; // ya se cambio de pestana
        this.lista.set(l);
        // Con la misma cedula es esa ficha; si solo se parecen, decide recepcion.
        this.elegida.set(Object.fromEntries(l.map((s) => [s.id, this.exacta(s)?.id ?? (s.coincidencias?.length ? undefined : '')])));
        this.cargando.set(false);
      },
      error: (err) => {
        if (estado !== this.estado()) return;
        this.error.set(err?.error?.mensaje || 'No se pudieron cargar las solicitudes');
        this.cargando.set(false);
      },
    });
  }

  vacio(): string { return PESTANAS.find((p) => p.estado === this.estado())!.vacio; }
  elegir(s: SolicitudCita, id: string): void { this.elegida.update((e) => ({ ...e, [s.id]: id })); }
  exacta(s: SolicitudCita): Coincidencia | undefined { return s.coincidencias?.find((c) => c.exacta); }
  puedeVerCitas(): boolean { return this.auth.puede('citas.ver'); }
  puedeAceptar(): boolean { return this.auth.puede('solicitudes.editar') && this.auth.puede('citas.crear'); }

  edad(s: SolicitudCita): string {
    const [a, m, d] = s.fecha_nacimiento.split('-').map(Number);
    const hoy = new Date();
    const cumplio = hoy.getMonth() + 1 > m || (hoy.getMonth() + 1 === m && hoy.getDate() >= d);
    const anios = hoy.getFullYear() - a - (cumplio ? 0 : 1);
    return anios === 1 ? '1 año' : `${anios} años`;
  }

  async aceptar(s: SolicitudCita): Promise<void> {
    const ficha = s.coincidencias?.find((c) => c.id === this.elegida()[s.id]);
    if (ficha && !ficha.nacimiento_igual && !(await this.confirm.confirmar({
      titulo: '¿Seguro que es la misma persona?',
      mensaje: `La fecha de nacimiento de ${s.nombre} no es la que tiene la ficha de ${ficha.nombre}. Compruébalo por teléfono antes de seguir. Para entrar a la videollamada vale la fecha de la ficha.`,
      aceptar: 'Sí, es la misma persona',
    }))) return;
    this.ocupado.set(true);
    this.srv.prepararPaciente(s.id, ficha?.id ?? null).subscribe({
      next: () => this.router.navigate(['/citas'], { queryParams: { solicitud: s.id } }),
      error: (err) => {
        this.ocupado.set(false);
        this.toast.errorHttp(err, 'No se pudo preparar la ficha');
        this.cargar();
      },
    });
  }

  async rechazar(s: SolicitudCita): Promise<void> {
    const motivo = await this.confirm.pedirTexto({
      titulo: `¿Rechazar la solicitud de ${s.nombre}?`,
      mensaje: 'Le enviaremos un correo con el motivo que escribas.',
      campo: 'Motivo',
      aceptar: 'Rechazar y avisar',
      peligroso: true,
    });
    if (motivo === null) return;
    this.srv.rechazar(s.id, motivo).subscribe({
      next: (r) => {
        if (r.avisada) this.toast.exito('Solicitud rechazada. Le avisamos por correo.');
        else this.toast.advertencia('Solicitud rechazada, pero no se pudo enviar el correo. Avísale por teléfono.');
        this.cargar();
      },
      error: (err) => {
        this.toast.errorHttp(err, 'No se pudo rechazar la solicitud');
        this.cargar();
      },
    });
  }

  // ---------- La pagina publica ----------

  enlace(): string { return `${location.origin}/c/${this.pagina()!.codigo}`; }

  async cambiarPagina(activa: boolean): Promise<void> {
    if (!activa && !(await this.confirm.confirmar({
      titulo: '¿Desactivar la página?',
      mensaje: 'Nadie podrá pedir citas por el enlace hasta que la actives de nuevo. Las solicitudes recibidas se conservan.',
      aceptar: 'Desactivar',
      peligroso: true,
    }))) return;
    this.ocupado.set(true);
    this.srv.guardarPagina(activa).subscribe({
      next: (p) => {
        this.ocupado.set(false);
        this.pagina.set(p);
        this.toast.exito(activa ? 'Página activa. Ya puedes compartir el enlace.' : 'Página desactivada.');
      },
      error: (err) => { this.ocupado.set(false); this.toast.errorHttp(err, 'No se pudo cambiar la página'); },
    });
  }

  copiar(): void {
    navigator.clipboard.writeText(this.enlace()).then(
      () => this.toast.exito('Enlace copiado.'),
      () => this.toast.error('No se pudo copiar. Selecciona el enlace y cópialo a mano.'),
    );
  }

  cartel(): void {
    const e = this.auth.empresaActiva();
    generarPdf({
      pageSize: 'LETTER',
      pageMargins: [50, 60, 50, 40],
      footer: () => '',
      content: [
        ...(e?.empresa_logo ? [{ image: e.empresa_logo, fit: [160, 90] as [number, number], alignment: 'center' as const }] : []),
        { text: e?.empresa_nombre ?? '', fontSize: 24, bold: true, alignment: 'center', margin: [0, 16, 0, 0] },
        { text: 'Pide tu cita por video o a domicilio', fontSize: 30, bold: true, alignment: 'center', margin: [0, 30, 0, 8] },
        { text: 'Escanea el código con la cámara de tu teléfono', fontSize: 16, alignment: 'center', margin: [0, 0, 0, 30] },
        { qr: this.enlace(), fit: 260, alignment: 'center' },
        { text: this.enlace(), fontSize: 15, alignment: 'center', margin: [0, 30, 0, 30] },
        { text: 'No necesitas ser paciente de la clínica. En una emergencia, llama al 911.', fontSize: 13, alignment: 'center' },
      ],
    });
  }
}
