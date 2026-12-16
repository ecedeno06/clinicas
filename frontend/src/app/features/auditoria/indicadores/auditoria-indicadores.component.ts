import { Component, computed, input } from '@angular/core';
import { SesionAuditoria, MotivoSalidaSesion } from '../../../core/models/models';
import { ETIQUETAS_MOTIVO, formatoDuracion } from '../auditoria.util';

interface Barra { nombre: string; valor: number; etiqueta: string; detalle: string; pct: number; }

const MAX_BARRAS = 5;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const plural = (n: number) => `${n} ${n === 1 ? 'sesión' : 'sesiones'}`;

// Una sesion expirada sin cerrar "dura" lo que duraba su token (12h o
// mas), no lo que la persona estuvo conectada: sumarla daria como primer
// lugar a quien solo cerro la pestana. Cuenta como sesion, no como tiempo.
const conTiempo = (s: SesionAuditoria) => s.motivo_salida !== 'expirada_sin_cerrar' && s.duracion_segundos !== null;

// Pastillas y graficos de la Auditoria. Se calculan sobre las filas que la
// tabla muestra, asi los filtros por columna tambien los mueven.
@Component({
  selector: 'app-auditoria-indicadores',
  standalone: true,
  templateUrl: './auditoria-indicadores.component.html',
  styleUrl: './auditoria-indicadores.component.css',
})
export class AuditoriaIndicadoresComponent {
  sesiones = input.required<SesionAuditoria[]>();
  desde = input('');
  hasta = input('');

  readonly duracion = formatoDuracion;
  readonly plural = plural;

  medidas = computed(() => this.sesiones().filter(conTiempo));
  sinMedir = computed(() => this.sesiones().length - this.medidas().length);
  enCurso = computed(() => this.sesiones().filter((s) => s.motivo_salida === 'en_curso').length);
  total = computed(() => this.medidas().reduce((t, s) => t + s.duracion_segundos!, 0));
  promedio = computed(() => this.medidas().length ? this.total() / this.medidas().length : null);
  masLarga = computed(() => this.medidas().reduce<SesionAuditoria | null>(
    (m, s) => !m || s.duracion_segundos! > m.duracion_segundos! ? s : m, null));

  // Agrupa por id: dos personas pueden llamarse igual.
  porUsuario = computed(() => this.agruparTiempo((s) => s.usuario_id, (s) => s.usuario_nombre));
  porClinica = computed(() => this.agruparTiempo((s) => s.empresa_nombre || '', (s) => s.empresa_nombre || 'Sin clínica'));

  porMotivo = computed<Barra[]>(() => {
    const n = new Map<MotivoSalidaSesion, number>();
    for (const s of this.sesiones()) n.set(s.motivo_salida, (n.get(s.motivo_salida) ?? 0) + 1);
    const filas = [...n].sort((a, b) => b[1] - a[1]);
    return filas.map(([motivo, valor]) => ({
      nombre: ETIQUETAS_MOTIVO[motivo] ?? motivo,
      valor,
      etiqueta: String(valor),
      detalle: `${plural(valor)} · ${this.parte(valor, this.sesiones().length)}`,
      pct: (valor / filas[0][1]) * 100,
    }));
  });

  cerradas = computed(() => this.sesiones().length - this.enCurso());
  inactivas = computed(() => this.sesiones().filter((s) => s.motivo_salida === 'inactividad').length);

  // Por dia hasta un mes; por semana hasta medio ano; luego por mes.
  porFecha = computed(() => {
    const fechas = this.sesiones().map((s) => this.medianoche(new Date(s.login_en)));
    if (!fechas.length) return { unidad: 'día', max: 0, columnas: [] };
    const tiempos = fechas.map((f) => f.getTime());
    const ini = new Date(Math.min(...tiempos, this.deISO(this.desde()) ?? Infinity));
    const fin = new Date(Math.max(...tiempos, this.deISO(this.hasta()) ?? -Infinity));
    const dias = Math.round((fin.getTime() - ini.getTime()) / 86400000) + 1;
    const paso = dias <= 31 ? 'día' : dias <= 183 ? 'semana' : 'mes';

    const inicio = (f: Date): Date => {
      if (paso === 'mes') return new Date(f.getFullYear(), f.getMonth(), 1);
      if (paso === 'semana') return new Date(f.getFullYear(), f.getMonth(), f.getDate() - ((f.getDay() + 6) % 7));
      return f;
    };
    const cuenta = new Map<number, number>();
    for (const f of fechas) { const k = inicio(f).getTime(); cuenta.set(k, (cuenta.get(k) ?? 0) + 1); }

    const cubos: Date[] = [];
    for (let f = inicio(ini); f <= fin;) {
      cubos.push(f);
      f = paso === 'mes' ? new Date(f.getFullYear(), f.getMonth() + 1, 1)
        : new Date(f.getFullYear(), f.getMonth(), f.getDate() + (paso === 'semana' ? 7 : 1));
    }
    const max = Math.max(...cuenta.values());
    const cada = Math.ceil(cubos.length / 5);
    return {
      unidad: paso,
      max,
      columnas: cubos.map((f, i) => {
        const n = cuenta.get(f.getTime()) ?? 0;
        const texto = paso === 'mes' ? `${MESES[f.getMonth()]} ${f.getFullYear()}` : `${f.getDate()} ${MESES[f.getMonth()]}`;
        return {
          clave: f.getTime(),
          n,
          alto: (n / max) * 100,
          // Solo el primer maximo lleva numero si hay muchas columnas.
          rotulo: n > 0 && (cubos.length <= 12 || n === max),
          eje: i % cada === 0 ? texto : '',
          detalle: `${paso === 'semana' ? 'Semana del ' : ''}${texto}: ${plural(n)}`,
        };
      }),
    };
  });

  parte(valor: number, total: number): string {
    return total ? `${Math.round((valor / total) * 100)}%` : '0%';
  }

  private agruparTiempo(clave: (s: SesionAuditoria) => string, nombre: (s: SesionAuditoria) => string): Barra[] {
    const grupos = new Map<string, { nombre: string; seg: number; n: number }>();
    for (const s of this.medidas()) {
      const g = grupos.get(clave(s)) ?? { nombre: nombre(s), seg: 0, n: 0 };
      g.seg += s.duracion_segundos!;
      g.n++;
      grupos.set(clave(s), g);
    }
    const filas = [...grupos.values()].sort((a, b) => b.seg - a.seg);
    const visibles = filas.slice(0, MAX_BARRAS);
    const resto = filas.slice(MAX_BARRAS);
    if (resto.length) {
      visibles.push({
        nombre: `Otros (${resto.length})`,
        seg: resto.reduce((t, g) => t + g.seg, 0),
        n: resto.reduce((t, g) => t + g.n, 0),
      });
    }
    const max = Math.max(...visibles.map((g) => g.seg), 1);
    return visibles.map((g) => ({
      nombre: g.nombre,
      valor: g.seg,
      etiqueta: formatoDuracion(g.seg),
      detalle: `${plural(g.n)} · ${this.parte(g.seg, this.total())} del tiempo`,
      pct: (g.seg / max) * 100,
    }));
  }

  private medianoche(f: Date): Date {
    return new Date(f.getFullYear(), f.getMonth(), f.getDate());
  }

  private deISO(iso: string): number | null {
    if (!iso) return null;
    const [a, m, d] = iso.split('-').map(Number);
    return new Date(a, m - 1, d).getTime();
  }
}
