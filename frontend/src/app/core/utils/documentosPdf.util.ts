import { TDocumentDefinitions } from 'pdfmake/interfaces';
import { encabezadoClinica, formatoFechaCorta } from './pdf.util';

// PDF de una receta y de una orden de laboratorio. Los usan la consulta (al
// imprimir) y la pagina publica que abre el paciente desde su enlace.

export interface ContextoDocumento {
  empresa_nombre?: string | null;
  empresa_logo?: string | null;
  doctor_nombre: string;
  especialidad?: string | null;
  paciente_nombre: string;
}

export interface RecetaPdf {
  created_at?: string;
  indicaciones_generales?: string | null;
  medicamentos: { medicamento: string; dosis?: string | null; frecuencia?: string | null; duracion?: string | null; indicaciones?: string | null }[];
}

export interface ExamenPdf {
  nombre_examen: string;
  valor_referencia?: string | null;
  resultado?: string | null;
  unidad?: string | null;
  // Vacia: el examen se escribio a mano, no es del catalogo.
  categoria_nombre?: string | null;
}

export interface OrdenPdf {
  id: string;
  created_at?: string;
  fecha_cita?: string;
  observaciones?: string | null;
  examenes: ExamenPdf[];
}

const linea = (text: string, abajo = 2, color?: string) => ({ text, color, margin: [0, 0, 0, abajo] as [number, number, number, number] });
const nota = (titulo: string, texto?: string | null) => (texto ? [{ text: `${titulo}: ${texto}`, margin: [0, 10, 0, 0] as [number, number, number, number] }] : []);
const cabecera = (titulos: string[]) => titulos.map((t) => ({ text: t, bold: true }));
// Fecha local: en la noche de Panama, en UTC ya es el dia siguiente.
const fechaLocal = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB') : '');

export function pdfReceta(r: RecetaPdf, c: ContextoDocumento): TDocumentDefinitions {
  return {
    pageMargins: [30, 30, 30, 30],
    content: [
      ...(encabezadoClinica(c.empresa_logo, c.empresa_nombre, 'Receta médica') as any[]),
      linea(c.especialidad ? `${c.doctor_nombre}  ·  ${c.especialidad}` : c.doctor_nombre),
      linea(`Paciente: ${c.paciente_nombre}`),
      linea(`Fecha: ${fechaLocal(r.created_at)}`, 10, '#64748b'),
      {
        table: {
          headerRows: 1,
          widths: ['*', 'auto', 'auto', 'auto', '*'],
          body: [
            cabecera(['Medicamento', 'Dosis', 'Frecuencia', 'Duración', 'Indicaciones']),
            ...r.medicamentos.map((m) => [m.medicamento, m.dosis || '-', m.frecuencia || '-', m.duracion || '-', m.indicaciones || '-']),
          ],
        },
        layout: 'lightHorizontalLines',
      },
      ...nota('Indicaciones generales', r.indicaciones_generales),
    ],
    defaultStyle: { fontSize: 9 },
  };
}

export function pdfOrdenLaboratorio(o: OrdenPdf, c: ContextoDocumento): TDocumentDefinitions {
  const body: any[] = [cabecera(['Examen', 'Valor de referencia', 'Resultado', 'Unidad'])];
  for (const [categoria, examenes] of examenesPorCategoria(o.examenes)) {
    body.push([{ text: categoria, colSpan: 4, bold: true, fillColor: '#f1f5f9', margin: [0, 3, 0, 3] }, {}, {}, {}]);
    for (const e of examenes) body.push([e.nombre_examen, e.valor_referencia || '-', e.resultado || '-', e.unidad || '-']);
  }
  return {
    pageMargins: [30, 30, 30, 30],
    content: [
      ...(encabezadoClinica(c.empresa_logo, c.empresa_nombre, 'Orden de laboratorio') as any[]),
      linea(`Orden: #${o.id.slice(0, 8).toUpperCase()}`),
      linea(c.doctor_nombre),
      linea(`Paciente: ${c.paciente_nombre}`),
      linea(`Fecha: ${o.fecha_cita ? formatoFechaCorta(o.fecha_cita) : fechaLocal(o.created_at)}`, 10, '#64748b'),
      { table: { headerRows: 1, widths: ['*', 'auto', 'auto', 'auto'], body }, layout: 'lightHorizontalLines' },
      ...nota('Observaciones', o.observaciones),
    ],
    defaultStyle: { fontSize: 9 },
  };
}

export function examenesPorCategoria<T extends ExamenPdf>(examenes: T[]): [string, T[]][] {
  const grupos = new Map<string, T[]>();
  for (const e of examenes) {
    const categoria = e.categoria_nombre || 'Otros examenes';
    grupos.set(categoria, [...(grupos.get(categoria) ?? []), e]);
  }
  return [...grupos.entries()];
}
