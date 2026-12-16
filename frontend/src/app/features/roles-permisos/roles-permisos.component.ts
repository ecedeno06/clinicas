import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { concatMap, finalize, forkJoin, from, tap } from 'rxjs';
import { AccionSeguridad, ModuloSeguridad, RolSeguridad } from '../../core/models/models';
import { SeguridadService } from '../../core/services/seguridad.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { ToastService } from '../../core/services/toast.service';

const COLUMNAS = ['ver', 'crear', 'editar', 'eliminar'];

interface Borrador { permisos: ReadonlySet<string>; exige_2fa: boolean }

// Una opcion del menu lateral: la da el permiso "ver" de su modulo, o es fija
// (siempre de esos roles, sin permiso que elegir; [] = solo super-admin).
interface OpcionMenu { nombre: string; modulo?: string; fijo?: string[] | 'todos'; nota?: string }

// Mantener igual al menu de layout.component.html.
const MENU: OpcionMenu[] = [
  { nombre: 'Resumen', modulo: 'dashboard' },
  { nombre: 'Citas', modulo: 'citas' },
  { nombre: 'Pacientes', modulo: 'pacientes' },
  { nombre: 'Doctores', modulo: 'doctores' },
  { nombre: 'Especialidades', modulo: 'especialidades' },
  { nombre: 'Reportes', modulo: 'reportes', nota: 'Con todos sus reportes' },
  { nombre: 'Sucursales', modulo: 'sucursales' },
  { nombre: 'Campañas', modulo: 'campanas' },
  { nombre: 'Usuarios', modulo: 'usuarios' },
  { nombre: 'Consultas a fichas', modulo: 'accesos' },
  { nombre: 'Exámenes Lab.', modulo: 'examenes' },
  { nombre: 'Clínicas', fijo: [] },
  { nombre: 'Antecedentes', fijo: [], nota: 'El catálogo' },
  { nombre: 'Roles y permisos', fijo: [] },
  { nombre: 'Política de password', fijo: [] },
  { nombre: 'Intentos de ingreso', fijo: [] },
  { nombre: 'Auditoría', fijo: [] },
  { nombre: 'Logs', fijo: [] },
  { nombre: 'Términos y privacidad', fijo: [] },
  { nombre: 'Mi Perfil', fijo: ['doctor', 'paciente'] },
  { nombre: 'Mis Citas', fijo: ['paciente'] },
  { nombre: 'Mis Clínicas', fijo: ['paciente'] },
  { nombre: 'Guía de usuario', fijo: 'todos' },
];

type Panel = 'nuevo' | 'renombrar' | 'eliminar';

// Roles y permisos (solo super-admin): que puede hacer cada rol en cada
// modulo. Son los mismos en todas las clinicas.
@Component({
  selector: 'app-roles-permisos',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet],
  templateUrl: './roles-permisos.component.html',
  styleUrl: './roles-permisos.component.css',
})
export class RolesPermisosComponent implements OnInit {
  private readonly srv = inject(SeguridadService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly columnas = COLUMNAS;
  pestana = signal<'roles' | 'menu'>('roles');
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
        if (roles.length) this.elegir(roles.find((r) => r.codigo === 'recepcionista') ?? roles[0]);
      },
      error: (err) => { this.error.set(err?.error?.mensaje || 'No se pudieron cargar los roles'); this.cargando.set(false); },
    });
  }

  // ---------- Cambios sin guardar ----------
  // Por rol: se puede pasar de uno a otro, o de pestana, sin perderlos.
  private borradores = signal<Readonly<Record<string, Borrador>>>({});
  private codigo = signal<string | null>(null);
  rol = computed(() => this.roles().find((r) => r.codigo === this.codigo()) ?? null);
  permisos = computed(() => this.permisosDe(this.rol()));
  exige2FA = computed(() => { const r = this.rol(); return r ? this.borradores()[r.codigo]?.exige_2fa ?? r.exige_2fa : false; });
  guardando = signal(false);

  cambiados = computed(() => this.roles().filter((r) => {
    const b = this.borradores()[r.codigo];
    return !!b && (b.exige_2fa !== r.exige_2fa || b.permisos.size !== r.permisos.length || r.permisos.some((p) => !b.permisos.has(p)));
  }));
  textoCambios = computed(() => this.cambiados().length
    ? `Cambios sin guardar en ${this.cambiados().map((r) => r.nombre).join(', ')}`
    : 'Sin cambios');
  cambiado(r: RolSeguridad): boolean { return this.cambiados().includes(r); }

  private permisosDe(r: RolSeguridad | null): ReadonlySet<string> {
    return r ? this.borradores()[r.codigo]?.permisos ?? new Set(r.permisos) : new Set();
  }
  private cambiar(r: RolSeguridad, cambio: Partial<Borrador>): void {
    const actual = { permisos: this.permisosDe(r), exige_2fa: this.borradores()[r.codigo]?.exige_2fa ?? r.exige_2fa };
    this.borradores.update((b) => ({ ...b, [r.codigo]: { ...actual, ...cambio } }));
  }
  alternar2FA(): void { this.cambiar(this.rol()!, { exige_2fa: !this.exige2FA() }); }

  elegir(r: RolSeguridad): void { this.codigo.set(r.codigo); }

  descartar(): void { this.borradores.set({}); }

  // Lo usa la ruta, al ir a otra pantalla.
  async puedeSalir(): Promise<boolean> {
    if (!this.cambiados().length) return true;
    return this.confirm.confirmar({ titulo: '¿Salir sin guardar?', mensaje: `${this.textoCambios()}.`, aceptar: 'Salir sin guardar', peligroso: true });
  }

  @HostListener('window:beforeunload', ['$event'])
  alCerrarPestana(e: BeforeUnloadEvent): void { if (this.cambiados().length) e.preventDefault(); }

  // ---------- Menu por rol ----------
  readonly menu = MENU;
  // El paciente no usa el menu del personal.
  rolesMenu = computed(() => [...this.roles().filter((r) => r.codigo !== 'paciente'), ...this.roles().filter((r) => r.codigo === 'paciente')]);
  veMenu(r: RolSeguridad, o: OpcionMenu): boolean {
    return o.modulo ? r.activo && this.permisosDe(r).has(`${o.modulo}.ver`) : o.fijo === 'todos' || !!o.fijo?.includes(r.codigo);
  }
  alternarMenu(r: RolSeguridad, o: OpcionMenu): void {
    this.conAccion(r, this.modulos().find((m) => m.codigo === o.modulo)!, 'ver');
  }

  // ---------- Permisos de un rol ----------
  tiene(m: ModuloSeguridad, accion: string): boolean { return this.permisos().has(`${m.codigo}.${accion}`); }

  // Sin "Ver" no se llega a la pantalla: va incluido en cualquier otra, y
  // quitarlo quita las demas.
  alternar(m: ModuloSeguridad, accion: string): void { this.conAccion(this.rol()!, m, accion); }
  private conAccion(r: RolSeguridad, m: ModuloSeguridad, accion: string): void {
    const p = new Set(this.permisosDe(r));
    const id = `${m.codigo}.${accion}`;
    if (!p.delete(id)) {
      p.add(id);
      if (m.acciones.includes('ver')) p.add(`${m.codigo}.ver`);
    } else if (accion === 'ver') {
      m.acciones.forEach((a) => p.delete(`${m.codigo}.${a}`));
    }
    this.cambiar(r, { permisos: p });
  }

  todo(m: ModuloSeguridad): boolean { return m.acciones.every((a) => this.tiene(m, a)); }
  alternarTodo(m: ModuloSeguridad): void {
    const p = new Set(this.permisos());
    const quitar = this.todo(m);
    m.acciones.forEach((a) => (quitar ? p.delete(`${m.codigo}.${a}`) : p.add(`${m.codigo}.${a}`)));
    this.cambiar(this.rol()!, { permisos: p });
  }

  guardar(): void {
    const roles = this.cambiados();
    this.guardando.set(true);
    // Uno tras otro: si alguno falla, los anteriores ya quedaron guardados y
    // ese y los siguientes siguen como cambios pendientes.
    from(roles).pipe(
      concatMap((r) => this.srv.guardarPermisos(r.codigo, [...this.permisosDe(r)], this.borradores()[r.codigo].exige_2fa).pipe(
        tap((res) => { this.reemplazar({ ...r, ...res }); this.olvidar(r); }))),
      finalize(() => this.guardando.set(false)),
    ).subscribe({
      complete: () => this.toast.exito(roles.length === 1 ? `Permisos de «${roles[0].nombre}» guardados.` : `Permisos de ${roles.length} roles guardados.`),
      error: (err) => this.toast.errorHttp(err, 'No se pudieron guardar todos los permisos'),
    });
  }
  private olvidar(r: RolSeguridad): void {
    this.borradores.update((b) => { const { [r.codigo]: _, ...resto } = b; return resto; });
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

  abrir(panel: Panel): void {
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
          this.elegir(nuevo);
          this.pestana.set('roles');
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
          this.olvidar(r!);
          this.roles.update((l) => l.filter((x) => x.codigo !== r!.codigo));
          this.elegir(this.roles()[0]);
          fin('Rol eliminado.');
        },
        error,
      });
    }
  }
}
