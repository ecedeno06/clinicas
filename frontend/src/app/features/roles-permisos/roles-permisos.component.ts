import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { AccionSeguridad, ModuloSeguridad, RolSeguridad } from '../../core/models/models';
import { SeguridadService } from '../../core/services/seguridad.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { ToastService } from '../../core/services/toast.service';

const COLUMNAS = ['ver', 'crear', 'editar', 'eliminar'];

type Panel = 'nuevo' | 'renombrar' | 'eliminar';

// Roles y permisos (solo super-admin): que puede hacer cada rol en cada
// modulo. Son los mismos en todas las clinicas.
@Component({
  selector: 'app-roles-permisos',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './roles-permisos.component.html',
  styleUrl: './roles-permisos.component.css',
})
export class RolesPermisosComponent implements OnInit {
  private readonly srv = inject(SeguridadService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly columnas = COLUMNAS;
  cargando = signal(true);
  error = signal<string | null>(null);
  roles = signal<RolSeguridad[]>([]);
  private modulos = signal<ModuloSeguridad[]>([]);
  private acciones = signal<AccionSeguridad[]>([]);

  grupos = computed(() => [...new Set(this.modulos().map((m) => m.grupo))].map((nombre) => ({
    nombre,
    modulos: this.modulos().filter((m) => m.grupo === nombre).map((m) => ({
      ...m,
      // Las que no tienen columna propia (dar acceso, bloquear...).
      otras: this.acciones().filter((a) => m.acciones.includes(a.codigo) && !COLUMNAS.includes(a.codigo)),
    })),
  })));
  nombreAccion(codigo: string): string { return this.acciones().find((a) => a.codigo === codigo)?.nombre ?? codigo; }

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    forkJoin([this.srv.catalogo(), this.srv.roles()]).subscribe({
      next: ([c, roles]) => {
        this.modulos.set(c.modulos);
        this.acciones.set(c.acciones);
        this.roles.set(roles);
        this.cargando.set(false);
        if (roles.length) this.mostrar(roles.find((r) => r.codigo === 'recepcionista') ?? roles[0]);
      },
      error: (err) => { this.error.set(err?.error?.mensaje || 'No se pudieron cargar los roles'); this.cargando.set(false); },
    });
  }

  // ---------- Rol elegido y sus cambios sin guardar ----------
  private codigo = signal<string | null>(null);
  rol = computed(() => this.roles().find((r) => r.codigo === this.codigo()) ?? null);
  permisos = signal<ReadonlySet<string>>(new Set());
  exige2FA = signal(false);
  guardando = signal(false);

  hayCambios = computed(() => {
    const r = this.rol();
    if (!r) return false;
    const p = this.permisos();
    return r.exige_2fa !== this.exige2FA() || r.permisos.length !== p.size || r.permisos.some((x) => !p.has(x));
  });

  private mostrar(r: RolSeguridad): void {
    this.codigo.set(r.codigo);
    this.permisos.set(new Set(r.permisos));
    this.exige2FA.set(r.exige_2fa);
  }

  async elegir(r: RolSeguridad): Promise<void> {
    if (r.codigo === this.codigo() || !(await this.puedeSalir())) return;
    this.mostrar(r);
  }

  descartar(): void { const r = this.rol(); if (r) this.mostrar(r); }

  // Tambien lo usa la ruta, al ir a otra pantalla.
  async puedeSalir(): Promise<boolean> {
    if (!this.hayCambios()) return true;
    return this.confirm.confirmar({
      titulo: '¿Descartar los cambios?',
      mensaje: `Cambiaste los permisos de «${this.rol()!.nombre}» y no los has guardado.`,
      aceptar: 'Descartar',
      peligroso: true,
    });
  }

  @HostListener('window:beforeunload', ['$event'])
  alCerrarPestana(e: BeforeUnloadEvent): void { if (this.hayCambios()) e.preventDefault(); }

  tiene(m: ModuloSeguridad, accion: string): boolean { return this.permisos().has(`${m.codigo}.${accion}`); }

  // Sin "Ver" no se llega a la pantalla: va incluido en cualquier otra, y
  // quitarlo quita las demas.
  alternar(m: ModuloSeguridad, accion: string): void {
    const p = new Set(this.permisos());
    const id = `${m.codigo}.${accion}`;
    if (!p.delete(id)) {
      p.add(id);
      if (m.acciones.includes('ver')) p.add(`${m.codigo}.ver`);
    } else if (accion === 'ver') {
      m.acciones.forEach((a) => p.delete(`${m.codigo}.${a}`));
    }
    this.permisos.set(p);
  }

  todo(m: ModuloSeguridad): boolean { return m.acciones.every((a) => this.tiene(m, a)); }
  alternarTodo(m: ModuloSeguridad): void {
    const p = new Set(this.permisos());
    const quitar = this.todo(m);
    m.acciones.forEach((a) => (quitar ? p.delete(`${m.codigo}.${a}`) : p.add(`${m.codigo}.${a}`)));
    this.permisos.set(p);
  }

  guardar(): void {
    const r = this.rol();
    if (!r) return;
    this.guardando.set(true);
    this.srv.guardarPermisos(r.codigo, [...this.permisos()], this.exige2FA()).subscribe({
      next: (res) => {
        this.guardando.set(false);
        this.reemplazar({ ...r, ...res });
        this.toast.exito(`Permisos de «${r.nombre}» guardados.`);
      },
      error: (err) => { this.guardando.set(false); this.toast.errorHttp(err, 'No se pudieron guardar los permisos'); },
    });
  }

  private reemplazar(r: RolSeguridad): void { this.roles.update((l) => l.map((x) => (x.codigo === r.codigo ? r : x))); }

  async cambiarActivo(r: RolSeguridad): Promise<void> {
    if (r.activo && !(await this.confirm.confirmar({
      titulo: `¿Desactivar el rol «${r.nombre}»?`,
      mensaje: r.usuarios
        ? `${r.usuarios === 1 ? 'La persona que lo tiene se queda' : `Las ${r.usuarios} personas que lo tienen se quedan`} sin permisos hasta que lo actives de nuevo o les cambies el rol.`
        : 'No se podrá asignar hasta que lo actives de nuevo.',
      aceptar: 'Desactivar',
      peligroso: true,
    }))) return;
    this.srv.actualizarRol(r.codigo, { activo: !r.activo }).subscribe({
      next: () => { this.reemplazar({ ...r, activo: !r.activo }); this.toast.exito(r.activo ? 'Rol desactivado.' : 'Rol activado.'); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo cambiar el rol'),
    });
  }

  // ---------- Panel: crear, renombrar o eliminar ----------
  panel = signal<Panel | null>(null);
  nombre = '';
  copiarDe = '';
  password = '';
  enviando = signal(false);
  errorPanel = signal<string | null>(null);

  async abrir(panel: Panel): Promise<void> {
    // Al crear se pasa al rol nuevo; al eliminar, se deja este.
    if (panel !== 'renombrar' && !(await this.puedeSalir())) return;
    if (panel !== 'renombrar') this.descartar();
    this.nombre = panel === 'renombrar' ? this.rol()!.nombre : '';
    this.copiarDe = '';
    this.password = '';
    this.errorPanel.set(null);
    this.panel.set(panel);
  }

  enviar(): void {
    const r = this.rol();
    const fin = (texto: string) => { this.enviando.set(false); this.panel.set(null); this.toast.exito(texto); };
    const error = (err: any) => { this.enviando.set(false); this.errorPanel.set(err?.error?.mensaje || 'No se pudo completar la acción'); };
    this.errorPanel.set(null);
    this.enviando.set(true);
    if (this.panel() === 'nuevo') {
      const origen = this.roles().find((x) => x.codigo === this.copiarDe);
      this.srv.crearRol(this.nombre, this.copiarDe || null).subscribe({
        next: (n) => {
          const nuevo = { ...n, usuarios: 0, permisos: [...(origen?.permisos ?? [])] };
          this.roles.update((l) => [...l, nuevo]);
          this.mostrar(nuevo);
          fin('Rol creado. Revisa sus permisos.');
        },
        error,
      });
    } else if (this.panel() === 'renombrar') {
      this.srv.actualizarRol(r!.codigo, { nombre: this.nombre }).subscribe({
        next: (n) => { this.reemplazar({ ...r!, nombre: n.nombre }); fin('Nombre cambiado.'); },
        error,
      });
    } else {
      this.srv.eliminarRol(r!.codigo, this.password).subscribe({
        next: () => {
          this.roles.update((l) => l.filter((x) => x.codigo !== r!.codigo));
          this.mostrar(this.roles()[0]);
          fin('Rol eliminado.');
        },
        error,
      });
    }
  }
}
