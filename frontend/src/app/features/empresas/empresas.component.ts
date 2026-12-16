import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { EmpresasService } from '../../core/services/empresas.service';
import { AuthService } from '../../core/services/auth.service';
import { Empresa, UsuarioGlobal, UsuarioDeEmpresa, Rol, RolSeguridad } from '../../core/models/models';
import { TelefonoInputComponent } from '../../core/components/telefono-input/telefono-input.component';
import { SelectorFotoComponent } from '../../core/components/selector-foto/selector-foto.component';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { SeguridadService } from '../../core/services/seguridad.service';

@Component({
  selector: 'app-empresas',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule, TelefonoInputComponent, SelectorFotoComponent],
  templateUrl: './empresas.component.html',
  styleUrl: './empresas.component.css',
})
export class EmpresasComponent implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  private readonly seguridad = inject(SeguridadService);

  empresas = signal<Empresa[]>([]);
  panelAbierto = signal(false);
  editando = signal<Empresa | null>(null);

  filtroNombre = signal('');
  filtroIdentificacion = signal('');
  filtroEmail = signal('');

  hayFiltros = computed(() => !!(this.filtroNombre() || this.filtroIdentificacion() || this.filtroEmail()));

  limpiarFiltros(): void {
    this.filtroNombre.set('');
    this.filtroIdentificacion.set('');
    this.filtroEmail.set('');
  }

  empresasFiltradas = computed(() => {
    const nombre = this.filtroNombre().trim().toLowerCase();
    const identificacion = this.filtroIdentificacion().trim().toLowerCase();
    const email = this.filtroEmail().trim().toLowerCase();

    return this.empresas().filter((e) => {
      if (nombre && !e.nombre.toLowerCase().includes(nombre)) return false;
      if (identificacion && !(e.identificacion ?? '').toLowerCase().includes(identificacion)) return false;
      if (email && !(e.email ?? '').toLowerCase().includes(email)) return false;
      return true;
    });
  });

  usuariosGlobales = signal<UsuarioGlobal[]>([]);
  usuariosDeEmpresa = signal<UsuarioDeEmpresa[]>([]);
  usuarioParaAsociar = '';
  rolParaAsociar: Rol = 'recepcionista';
  // Los que se pueden dar al personal.
  private readonly todosLosRoles = signal<RolSeguridad[]>([]);
  readonly roles = computed(() => this.todosLosRoles().filter((r) => r.activo && r.codigo !== 'paciente'));
  nombreRol(codigo: string): string { return this.todosLosRoles().find((r) => r.codigo === codigo)?.nombre ?? codigo; }

  // Solo ofrece en el selector a los usuarios que todavia no estan asociados
  usuariosDisponibles = computed(() => {
    const yaAsociados = new Set(this.usuariosDeEmpresa().map((u) => u.id));
    return this.usuariosGlobales().filter((u) => !yaAsociados.has(u.id));
  });

  form = this.fb.group({
    nombre: ['', Validators.required],
    identificacion: [''],
    email: [''],
    telefono: [''],
    direccion: [''],
    logo: [null as string | null],
    activo: [true],
  });

  constructor(private fb: FormBuilder, private srv: EmpresasService, private auth: AuthService) {}

  ngOnInit(): void {
    this.cargar();
    this.seguridad.roles().subscribe((data) => this.todosLosRoles.set(data));
    this.srv.usuariosGlobales().subscribe((data) => this.usuariosGlobales.set(data));
  }

  cargar(): void { this.srv.listar().subscribe((data) => this.empresas.set(data)); }

  abrirNuevo(): void {
    this.editando.set(null);
    this.usuariosDeEmpresa.set([]);
    this.form.reset({ activo: true });
    this.panelAbierto.set(true);
  }

  abrirEditar(e: Empresa): void {
    this.editando.set(e);
    this.form.reset({ ...e });
    this.usuarioParaAsociar = '';
    this.rolParaAsociar = 'recepcionista';
    this.cargarUsuariosDeEmpresa(e.id);
    this.panelAbierto.set(true);
  }

  cargarUsuariosDeEmpresa(empresaId: string): void {
    this.srv.usuariosDeEmpresa(empresaId).subscribe((data) => this.usuariosDeEmpresa.set(data));
  }

  asociarUsuario(empresaId: string): void {
    if (!this.usuarioParaAsociar) return;
    this.srv.asociarUsuario(empresaId, { usuario_id: this.usuarioParaAsociar, rol: this.rolParaAsociar }).subscribe({
      next: () => {
        this.toast.exito('Usuario asociado a la clínica.');
        this.usuarioParaAsociar = '';
        this.rolParaAsociar = 'recepcionista';
        this.cargarUsuariosDeEmpresa(empresaId);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo asociar el usuario'),
    });
  }

  async desasociarUsuario(empresaId: string, u: UsuarioDeEmpresa): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Quitar a ${u.nombre} de esta clínica?`,
      aceptar: 'Quitar',
      peligroso: true,
    }))) return;
    this.srv.desasociarUsuario(empresaId, u.id, u.rol).subscribe({
      next: () => { this.toast.exito('Usuario quitado de la clínica.'); this.cargarUsuariosDeEmpresa(empresaId); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo quitar al usuario'),
    });
  }

  cerrarPanel(): void { this.panelAbierto.set(false); }

  onLogoCambiado(base64: string): void {
    this.form.get('logo')?.setValue(base64);
  }

  onLogoEliminado(): void {
    this.form.get('logo')?.setValue(null);
  }

  guardar(): void {
    if (this.form.invalid) return;
    const data = this.form.getRawValue();
    const actual = this.editando();
    const req = actual ? this.srv.actualizar(actual.id, data) : this.srv.crear(data);
    req.subscribe({
      next: () => {
        this.toast.exito('Clínica guardada.');
        if (actual) this.auth.actualizarEmpresaActiva(actual.id, data.nombre!, data.logo ?? null);
        this.cerrarPanel();
        this.cargar();
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar la clinica'),
    });
  }

  async eliminar(e: Empresa): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Eliminar la clínica ${e.nombre}?`,
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminar(e.id).subscribe({
      next: () => { this.toast.exito('Clínica eliminada.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar la clinica'),
    });
  }
}
