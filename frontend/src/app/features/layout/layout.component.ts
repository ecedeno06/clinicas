import { Component, ElementRef, OnDestroy, OnInit, computed, signal, inject, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, NavigationEnd, RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';
import { ThemeService } from '../../core/services/theme.service';
import { SessionService } from '../../core/services/session.service';
import { SelectorFotoComponent } from '../../core/components/selector-foto/selector-foto.component';
import { InactividadComponent } from '../../core/components/inactividad/inactividad.component';
import { CampanitaComponent } from '../../core/components/campanita/campanita.component';
import { AvisosFijosComponent } from '../../core/components/avisos-fijos/avisos-fijos.component';
import { PanelVisitaComponent } from '../../core/components/panel-visita/panel-visita.component';
import { NotificacionesService } from '../../core/services/notificaciones.service';
import { AceptarLegalesComponent } from '../../core/components/aceptar-legales/aceptar-legales.component';
import { SeguridadComponent } from '../seguridad/seguridad.component';
import { PasswordChecklistComponent } from '../../core/components/password-checklist/password-checklist.component';
import { passwordsCoincidenValidator, construirValidadorPolitica, construirValidadorPista, generarPasswordSegunPolitica } from '../../core/utils/password.util';
import { PoliticaPasswordService } from '../../core/services/politicaPassword.service';
import { PoliticaPassword } from '../../core/models/models';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';

const SIDEBAR_STORAGE_KEY = 'clinica_sidebar_colapsado';

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterOutlet, RouterLink, RouterLinkActive, SelectorFotoComponent, InactividadComponent, CampanitaComponent, AvisosFijosComponent, PanelVisitaComponent, AceptarLegalesComponent, SeguridadComponent, PasswordChecklistComponent],
  templateUrl: './layout.component.html',
  styleUrl: './layout.component.css',
})
export class LayoutComponent implements OnInit, OnDestroy {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly notificaciones = inject(NotificacionesService);

  private readonly zonaScroll = viewChild.required<ElementRef<HTMLElement>>('zonaScroll');
  private pantalla = '';

  anioActual = new Date().getFullYear();
  menuAbierto = signal(false);
  panelPasswordAbierto = signal(false);
  panelSeguridadAbierto = signal(false);
  panelEmailAbierto = signal(false);
  verPasswordNueva = signal(false);
  verPasswordConfirmar = signal(false);
  passwordGenerada = signal(false);
  // Un admin marco esta cuenta con debe_cambiar_password (al crearla o al
  // resetearle la contrasena) -- se fuerza el formulario, sin poder
  // cancelarlo, hasta que el usuario ponga una contrasena propia.
  cambioPasswordObligatorio = computed(() => !!this.auth.usuario()?.debe_cambiar_password);
  // Su rol o su cuenta exigen el 2FA. Primero la contrasena, si tambien esta pendiente.
  activar2FAObligatorio = computed(() => !this.cambioPasswordObligatorio() && !!this.auth.usuario()?.debe_activar_2fa);
  reportesAbierto = signal(false);
  sidebarColapsado = signal(localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1');
  // Menu off-canvas para pantallas angostas -- independiente de
  // sidebarColapsado (ese es el modo "solo iconos" de escritorio; en
  // mobile no tiene sentido, ahi el menu esta oculto por completo o
  // abierto a ancho completo). Se cierra solo al navegar (ver
  // ngOnInit) o al tocar el fondo/la "X".
  sidebarMobileAbierto = signal(false);

  // Cronometro de tiempo conectado (HH:MM:SS desde que se emitio el JWT
  // final), mostrado en el header. Puramente informativo -- no tiene
  // relacion con la expiracion real del token.
  tiempoConectado = signal('00:00:00');
  private timerTiempoConectado: ReturnType<typeof setInterval> | null = null;

  passwordForm = this.fb.group(
    {
      password_actual: ['', Validators.required],
      password_nueva: ['', [Validators.required]],
      password_confirmar: ['', Validators.required],
      pista: [''],
    },
    { validators: passwordsCoincidenValidator }
  );

  emailForm = this.fb.group({
    password_actual: ['', Validators.required],
    nuevo_email: ['', [Validators.required, Validators.email]],
  });
  enviandoCambioEmail = signal(false);

  // Se completa en ngOnInit (GET publico) -- hasta entonces el formulario
  // solo valida "required"/coincidencia, sin la politica todavia.
  politica = signal<PoliticaPassword | null>(null);

  constructor(
    public auth: AuthService,
    public theme: ThemeService,
    public sessionService: SessionService,
    private fb: FormBuilder,
    private politicaPasswordSrv: PoliticaPasswordService,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.sessionService.init();
    this.notificaciones.iniciar();
    this.auth.cargarPermisos().subscribe(); // por si cambiaron desde la ultima vez

    // Cierra el menu off-canvas de mobile al navegar -- por evento de
    // router en vez de un (click) en cada link, para no cerrarlo tambien
    // al tocar el toggle de "Reportes" (que solo despliega un submenu,
    // no navega).
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      this.sidebarMobileAbierto.set(false);
      // Cada pantalla empieza arriba (no al cambiar solo filtros de la URL).
      const pantalla = this.router.url.split(/[?#]/)[0];
      if (pantalla !== this.pantalla) this.zonaScroll().nativeElement.scrollTop = 0;
      this.pantalla = pantalla;
    });

    const inicio = this.auth.sessionStart ?? Date.now();
    this.actualizarTiempoConectado(inicio);
    this.timerTiempoConectado = setInterval(() => this.actualizarTiempoConectado(inicio), 1000);

    // Trae base_datos (no viene en el token del login) para mostrarla en el
    // header -- evita confundir en que entorno se esta trabajando
    // (ej. clinica_medica local vs neondb en la nube).
    this.auth.obtenerMe().subscribe({ error: () => {} });

    this.politicaPasswordSrv.obtener().subscribe({
      next: (p) => {
        this.politica.set(p);
        this.passwordForm.get('password_nueva')?.addValidators(construirValidadorPolitica(p));
        this.passwordForm.addValidators(construirValidadorPista(p));
        this.passwordForm.get('password_nueva')?.updateValueAndValidity();
        this.passwordForm.updateValueAndValidity();
      },
      error: () => {}, // sin la politica, el formulario sigue funcionando con las reglas base (required/coincidencia)
    });
  }

  ngOnDestroy(): void {
    this.sessionService.detener();
    // Al salir: el siguiente usuario no debe ver nada del anterior.
    this.notificaciones.detener();
    this.toast.limpiar();
    if (this.timerTiempoConectado) clearInterval(this.timerTiempoConectado);
  }

  private actualizarTiempoConectado(inicio: number): void {
    const totalSegundos = Math.floor((Date.now() - inicio) / 1000);
    const horas = Math.floor(totalSegundos / 3600);
    const minutos = Math.floor((totalSegundos % 3600) / 60);
    const segundos = totalSegundos % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    this.tiempoConectado.set(`${pad(horas)}:${pad(minutos)}:${pad(segundos)}`);
  }

  toggleSidebar(): void {
    const nuevo = !this.sidebarColapsado();
    this.sidebarColapsado.set(nuevo);
    localStorage.setItem(SIDEBAR_STORAGE_KEY, nuevo ? '1' : '0');
  }

  toggleSidebarMobile(): void {
    this.sidebarMobileAbierto.set(!this.sidebarMobileAbierto());
  }

  iniciales(): string {
    const nombre = this.auth.usuario()?.nombre || '';
    return nombre
      .split(' ')
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('');
  }

  onFotoPerfilCambiada(base64: string): void {
    this.auth.actualizarAvatar(base64).subscribe({
      next: () => this.toast.exito('Foto de perfil actualizada.'),
      error: (err) => this.toast.errorHttp(err, 'No se pudo actualizar la foto de perfil'),
    });
  }

  async eliminarFotoPerfil(): Promise<void> {
    this.menuAbierto.set(false);
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar tu foto de perfil?',
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.auth.actualizarAvatar(null).subscribe({
      next: () => this.toast.exito('Foto de perfil eliminada.'),
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar la foto de perfil'),
    });
  }

  // El selector de foto ya pregunta su propia confirmacion antes de emitir
  // esto -- no se vuelve a confirmar aqui (a diferencia de
  // eliminarFotoPerfil(), llamado directo desde el item de menu).
  onFotoPerfilEliminada(): void {
    this.auth.actualizarAvatar(null).subscribe({
      next: () => this.toast.exito('Foto de perfil eliminada.'),
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar la foto de perfil'),
    });
  }

  abrirCambioPassword(): void {
    this.menuAbierto.set(false);
    this.passwordForm.reset();
    this.verPasswordNueva.set(false);
    this.verPasswordConfirmar.set(false);
    this.passwordGenerada.set(false);
    this.panelPasswordAbierto.set(true);
  }

  generarPassword(): void {
    const pol = this.politica();
    if (!pol) return;
    const nueva = generarPasswordSegunPolitica(pol);
    this.passwordForm.patchValue({ password_nueva: nueva, password_confirmar: nueva });
    this.passwordForm.get('password_nueva')?.markAsTouched();
    this.passwordForm.get('password_confirmar')?.markAsTouched();
    this.verPasswordNueva.set(true);
    this.verPasswordConfirmar.set(true);
    this.passwordGenerada.set(true);
    navigator.clipboard?.writeText(nueva).catch(() => {});
  }

  cerrarCambioPassword(): void {
    if (this.cambioPasswordObligatorio()) return;
    this.panelPasswordAbierto.set(false);
  }

  abrirSeguridad(): void {
    this.menuAbierto.set(false);
    this.panelSeguridadAbierto.set(true);
  }

  // Lo que pidio la pantalla mientras faltaba el 2FA se rechazo: se carga de nuevo.
  recargar(): void { location.reload(); }

  cerrarSeguridad(): void { this.panelSeguridadAbierto.set(false); }

  guardarPassword(): void {
    if (this.passwordForm.invalid) return;
    const { password_actual, password_nueva, pista } = this.passwordForm.getRawValue();
    // Si se deja en blanco, no se toca la pista ya guardada (undefined).
    const pistaTexto = pista?.trim() ? pista.trim() : undefined;
    this.auth.cambiarPassword(password_actual!, password_nueva!, pistaTexto).subscribe({
      next: () => {
        this.cerrarCambioPassword();
        this.toast.exito('Contrasena actualizada correctamente.');
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo cambiar la contrasena'),
    });
  }

  // Autoservicio de cambio de correo de acceso: pide contrasena actual +
  // el correo nuevo, pero NO lo aplica de inmediato -- el backend manda un
  // enlace de confirmacion al correo nuevo (ver ConfirmarCambioEmailComponent)
  // y el cambio solo se hace efectivo cuando se confirma ese enlace.
  abrirCambioEmail(): void {
    this.menuAbierto.set(false);
    this.emailForm.reset();
    this.panelEmailAbierto.set(true);
  }

  cerrarCambioEmail(): void {
    this.panelEmailAbierto.set(false);
  }

  guardarCambioEmail(): void {
    if (this.emailForm.invalid) return;
    const { password_actual, nuevo_email } = this.emailForm.getRawValue();
    this.enviandoCambioEmail.set(true);
    this.auth.solicitarCambioEmail(password_actual!, nuevo_email!).subscribe({
      next: (res) => {
        this.enviandoCambioEmail.set(false);
        this.cerrarCambioEmail();
        this.toast.exito(res.mensaje);
      },
      error: (err) => {
        this.enviandoCambioEmail.set(false);
        this.toast.errorHttp(err, 'No se pudo solicitar el cambio de correo');
      },
    });
  }
}
