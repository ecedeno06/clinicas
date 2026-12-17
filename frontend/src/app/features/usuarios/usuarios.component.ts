import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { UsuariosService } from '../../core/services/usuarios.service';
import { SeguridadService } from '../../core/services/seguridad.service';
import { AuthService } from '../../core/services/auth.service';
import { PoliticaPasswordService } from '../../core/services/politicaPassword.service';
import { Usuario, Rol, RolSeguridad, PoliticaPassword } from '../../core/models/models';
import { TelefonoInputComponent } from '../../core/components/telefono-input/telefono-input.component';
import { PasswordChecklistComponent } from '../../core/components/password-checklist/password-checklist.component';
import { construirValidadorPolitica, generarPasswordSegunPolitica } from '../../core/utils/password.util';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';

@Component({
  selector: 'app-usuarios',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule, TelefonoInputComponent, PasswordChecklistComponent],
  templateUrl: './usuarios.component.html',
  styleUrl: './usuarios.component.css',
})
export class UsuariosComponent implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  private readonly seguridad = inject(SeguridadService);

  usuarios = signal<Usuario[]>([]);

  // ---------- Roles ----------
  private readonly rolesAsignables = signal<Pick<RolSeguridad, 'codigo' | 'nombre'>[]>([]);
  // Al editar, incluye el que ya tiene aunque este desactivado o no se pueda dar.
  readonly roles = computed(() => {
    const actual = this.editando()?.rol;
    const lista = this.rolesAsignables();
    return actual && !lista.some((r) => r.codigo === actual) ? [...lista, { codigo: actual, nombre: this.nombreRol(actual) }] : lista;
  });
  nombreRol(codigo: string): string {
    return this.rolesAsignables().find((r) => r.codigo === codigo)?.nombre ?? this.usuarios().find((u) => u.rol === codigo)?.rol_nombre ?? codigo;
  }
  panelAbierto = signal(false);
  editando = signal<Usuario | null>(null);
  usuarioExistente = signal<{ nombre: string } | null>(null);

  filtroNombre = signal('');
  filtroEmail = signal('');
  filtroRol = signal('');

  hayFiltros = computed(() => !!(this.filtroNombre() || this.filtroEmail() || this.filtroRol()));

  limpiarFiltros(): void {
    this.filtroNombre.set('');
    this.filtroEmail.set('');
    this.filtroRol.set('');
  }

  usuariosFiltrados = computed(() => {
    const nombre = this.filtroNombre().trim().toLowerCase();
    const email = this.filtroEmail().trim().toLowerCase();
    const rol = this.filtroRol().trim().toLowerCase();

    return this.usuarios().filter((u) => {
      if (nombre && !(u.nombre ?? '').toLowerCase().includes(nombre)) return false;
      if (email && !u.email.toLowerCase().includes(email)) return false;
      if (rol && !(u.rol ? this.nombreRol(u.rol) : '').toLowerCase().includes(rol)) return false;
      return true;
    });
  });

  form = this.fb.group({
    nombre: [''],
    email: ['', [Validators.required, Validators.email]],
    password: [''],
    telefono: [''],
    acepta_whatsapp: [false],
    rol: ['recepcionista' as Rol],
    activo: [true],
    exige_2fa: [false],
    es_super_admin: [false],
    acepta_correo_super_admin: [true],
  });

  politica = signal<PoliticaPassword | null>(null);
  verPassword = signal(false);
  passwordGenerada = signal(false);

  constructor(
    private fb: FormBuilder,
    private srv: UsuariosService,
    public auth: AuthService,
    private politicaPasswordSrv: PoliticaPasswordService
  ) {}

  ngOnInit(): void {
    this.cargar();
    this.seguridad.rolesAsignables().subscribe((r) => this.rolesAsignables.set(r));
    this.politicaPasswordSrv.obtener().subscribe({
      next: (p) => {
        this.politica.set(p);
        this.form.get('password')?.addValidators(construirValidadorPolitica(p));
        this.form.get('password')?.updateValueAndValidity();
      },
      error: () => {},
    });
  }
  cargar(): void { this.srv.listar().subscribe((data) => this.usuarios.set(data)); }

  // Se incrementa cada vez que se abre el panel (nuevo o editar) para que
  // una respuesta tardia de buscarPorEmail() (si el usuario cierra y
  // reabre el panel mientras esa consulta seguia en curso) no contamine
  // un formulario que ya se reseteo -- ver onEmailBlur().
  private tokenBusquedaEmail = 0;

  abrirNuevo(): void {
    this.tokenBusquedaEmail++;
    this.editando.set(null);
    this.usuarioExistente.set(null);
    this.verPassword.set(false);
    this.passwordGenerada.set(false);
    this.form.reset({ rol: 'recepcionista', activo: true, exige_2fa: false, es_super_admin: false, acepta_correo_super_admin: true });
    // nombre/password no son obligatorios aqui: si el email ya existe en el
    // sistema (otra clinica), el backend solo lo asocia a esta clinica (como
    // recepcionista por defecto; el rol se ajusta despues editando).
    this.panelAbierto.set(true);
  }

  abrirEditar(u: Usuario): void {
    this.tokenBusquedaEmail++;
    this.editando.set(u);
    this.usuarioExistente.set(null);
    this.verPassword.set(false);
    this.passwordGenerada.set(false);
    this.form.reset({ ...u, password: '' });
    this.form.get('password')?.clearValidators();
    this.form.get('password')?.updateValueAndValidity();
    this.panelAbierto.set(true);
  }

  cerrarPanel(): void { this.panelAbierto.set(false); }

  generarPassword(): void {
    const pol = this.politica();
    if (!pol) return;
    const nueva = generarPasswordSegunPolitica(pol);
    this.form.patchValue({ password: nueva });
    this.form.get('password')?.markAsTouched();
    this.verPassword.set(true);
    this.passwordGenerada.set(true);
    navigator.clipboard?.writeText(nueva).catch(() => {});
  }

  onEmailBlur(): void {
    if (this.editando()) return;
    const email = this.form.get('email')?.value;
    if (!email || this.form.get('email')?.invalid) {
      this.usuarioExistente.set(null);
      return;
    }
    const token = ++this.tokenBusquedaEmail;
    this.srv.buscarPorEmail(email).subscribe({
      next: (res) => {
        if (token !== this.tokenBusquedaEmail) return;
        this.usuarioExistente.set(res.existe ? { nombre: res.nombre! } : null);
      },
      error: () => {
        if (token !== this.tokenBusquedaEmail) return;
        this.usuarioExistente.set(null);
      },
    });
  }

  guardar(): void {
    if (this.form.invalid) return;
    const data: any = { ...this.form.getRawValue() };
    if (!data.password) delete data.password;
    if (this.usuarioExistente()) { delete data.nombre; delete data.password; }

    const actual = this.editando();
    // rol_actual: cual de sus roles de staff en esta clinica se esta
    // editando -- solo importa si tiene mas de uno (ej. admin Y doctor a
    // la vez); el backend lo ignora si no hace falta.
    if (actual) data.rol_actual = actual.rol;
    const req = actual ? this.srv.actualizar(actual.id, data) : this.srv.crear(data);
    req.subscribe({
      next: (u) => {
        if (u.falta_ficha_doctor) this.toast.advertencia(`Usuario guardado, pero ${u.nombre} todavía no verá sus citas. Entra a «Doctores» y pulsa «Invitar acceso» en su ficha, que debe tener el correo ${u.email}.`);
        else this.toast.exito('Usuario guardado.');
        this.cerrarPanel();
        this.cargar();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar el usuario'),
    });
  }

  async eliminar(u: Usuario): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Quitar a ${u.nombre} de esta clínica?`,
      aceptar: 'Quitar',
      peligroso: true,
    }))) return;
    this.srv.eliminar(u.id, u.rol ?? undefined).subscribe({
      next: () => { this.toast.exito('Usuario quitado de la clínica.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo quitar al usuario'),
    });
  }

  // A un super administrador solo lo gestiona otro (el servidor tambien lo rechaza).
  puedeTocar(u: Usuario): boolean { return this.auth.esSuperAdmin() || !u.es_super_admin; }

  // ---------- Bloqueo ----------
  readonly duraciones = [
    { minutos: 60, texto: '1 hora' },
    { minutos: 60 * 24, texto: '1 día' },
    { minutos: 60 * 24 * 7, texto: '7 días' },
    { minutos: 60 * 24 * 30, texto: '30 días' },
    { minutos: null, texto: 'Hasta que alguien lo desbloquee' },
  ];
  bloqueando = signal<Usuario | null>(null);
  minutosBloqueo: number | null = 60;
  enviandoBloqueo = signal(false);

  abrirBloqueo(u: Usuario): void {
    this.minutosBloqueo = 60;
    this.bloqueando.set(u);
  }

  bloquear(): void {
    const u = this.bloqueando()!;
    this.enviandoBloqueo.set(true);
    this.srv.bloquear(u.id, this.minutosBloqueo).subscribe({
      next: () => { this.enviandoBloqueo.set(false); this.bloqueando.set(null); this.toast.exito(`${u.nombre} ya no puede entrar.`); this.cargar(); },
      error: (err) => { this.enviandoBloqueo.set(false); this.toast.errorHttp(err, 'No se pudo bloquear al usuario'); },
    });
  }

  async desbloquear(u: Usuario): Promise<void> {
    if (!(await this.confirm.confirmar({ titulo: `¿Desbloquear a ${u.nombre}?`, mensaje: u.bloqueado ? 'Podrá entrar de nuevo con su contraseña de siempre.' : 'Se borran sus intentos fallidos y podrá entrar sin esperar.', aceptar: 'Desbloquear' }))) return;
    this.srv.desbloquear(u.id).subscribe({
      next: () => { this.toast.exito('Usuario desbloqueado.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo desbloquear al usuario'),
    });
  }

  reseteandoPassword = signal<string | null>(null);

  async resetearPassword(u: Usuario): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Restablecer la contraseña de ${u.nombre}?`,
      mensaje: `Se generará una contraseña nueva y se enviará a ${u.email}.`,
      aceptar: 'Enviar contraseña',
    }))) return;
    this.reseteandoPassword.set(u.id);
    this.srv.resetearPassword(u.id).subscribe({
      next: (res) => {
        this.reseteandoPassword.set(null);
        this.toast.exito(res.mensaje);
      },
      error: (err) => {
        this.reseteandoPassword.set(null);
        this.toast.errorHttp(err, 'No se pudo resetear la contrasena');
      },
    });
  }
}
