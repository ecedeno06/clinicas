import { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { descargarPdf } from '../utils/pdf.util';
import { NOMBRE_ROL, PasoGuia, RolGuia, SeccionGuia } from './guia-pasos';

// PDF de la Guia de usuario: portada con indice y un paso por pagina.
const TEAL = '#0d9488';

async function aBase64(src: string): Promise<string | null> {
  try {
    const r = await fetch(src);
    // Vercel responde index.html con 200 si la imagen no existe.
    if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) return null;
    const blob = await r.blob();
    return await new Promise<string>((ok, mal) => {
      const f = new FileReader();
      f.onload = () => ok(String(f.result));
      f.onerror = mal;
      f.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function descargarGuiaPdf(secciones: SeccionGuia[], rol: RolGuia, esHecho: (p: PasoGuia) => boolean): Promise<void> {
  const imagenes = new Map<string, string>();
  const rutas = secciones.flatMap((s) => s.pasos.flatMap((p) => p.imagenes.map((i) => i.src)));
  await Promise.all(rutas.map(async (src) => {
    const datos = await aBase64(src);
    if (datos) imagenes.set(src, datos);
  }));
  await descargarPdf(documento(secciones, rol, esHecho, imagenes), `guia-gestor-clinico-${rol}.pdf`);
}

function documento(secciones: SeccionGuia[], rol: RolGuia, esHecho: (p: PasoGuia) => boolean, imagenes: Map<string, string>): TDocumentDefinitions {
  const indice: Content[] = [];
  const paginas: Content[] = [];
  let n = 0;
  for (const s of secciones) {
    indice.push({ text: s.titulo, bold: true, fontSize: 11, color: '#0f172a', margin: [0, 8, 0, 2] });
    s.pasos.forEach((p, i) => {
      n++;
      indice.push({
        columns: [
          { text: `${n}. ${p.titulo}${p.opcional ? '  (opcional)' : ''}`, linkToDestination: p.id },
          { text: esHecho(p) ? 'Hecho' : '', width: 50, fontSize: 9, bold: true, color: '#15803d', alignment: 'right' },
        ],
        margin: [12, 1, 0, 1],
      });
      paginas.push(...pagina(p, n, i === 0 ? s : null, esHecho(p), imagenes));
    });
  }
  return {
    pageSize: 'LETTER',
    pageMargins: [48, 42, 48, 46],
    info: { title: 'Guía de usuario - Gestor Clínico' },
    content: [
      { text: 'Gestor Clínico', fontSize: 13, bold: true, color: TEAL, margin: [0, 30, 0, 0] },
      { text: 'Guía de usuario', fontSize: 30, bold: true, color: '#0f172a', margin: [0, 6, 0, 4] },
      { text: `${rol === 'otro' ? 'Pasos según tu rol' : `Pasos para el rol de ${NOMBRE_ROL[rol]}`}, en el orden recomendado.`, fontSize: 12, color: '#475569', margin: [0, 0, 0, 16] },
      ...indice,
      ...paginas,
    ],
    footer: (actual: number, total: number) => ({ text: `${actual} / ${total}`, alignment: 'right', margin: [0, 10, 48, 0], fontSize: 8, color: '#64748b' }),
    defaultStyle: { fontSize: 10, color: '#1e293b' },
  };
}

function pagina(p: PasoGuia, n: number, seccion: SeccionGuia | null, hecho: boolean, imagenes: Map<string, string>): Content[] {
  const fotos = p.imagenes.filter((i) => imagenes.has(i.src));
  const salida: Content[] = [
    {
      id: p.id,
      pageBreak: 'before',
      stack: [
        ...(seccion ? [
          { text: seccion.titulo.toUpperCase(), fontSize: 9, bold: true, color: TEAL },
          { text: seccion.descripcion, fontSize: 9, color: '#64748b', margin: [0, 1, 0, 8] as [number, number, number, number] },
        ] : []),
        {
          columns: [
            { text: `${n}. ${p.titulo}`, fontSize: 17, bold: true, color: '#0f172a' },
            { text: hecho ? 'Hecho' : p.opcional ? 'Opcional' : '', width: 60, fontSize: 9, bold: true, color: hecho ? '#15803d' : '#64748b', alignment: 'right', margin: [0, 7, 0, 0] },
          ],
        },
      ],
    } as Content, // "id" (destino del indice) falta en los tipos de pdfmake
    { text: p.resumen, fontSize: 11, color: '#334155', margin: [0, 8, 0, 8] },
    { ol: p.pasos.map((t) => ({ text: t, margin: [0, 1.5, 0, 1.5] as [number, number, number, number] })) },
  ];
  for (const c of p.consejos ?? []) salida.push({ text: [{ text: 'Consejo: ', bold: true }, c], fontSize: 9.5, color: '#78350f', margin: [0, 6, 0, 0] });
  if (p.menu) salida.push({ text: `En el menú: ${p.menu}`, fontSize: 9, color: '#64748b', margin: [0, 6, 0, 0] });
  for (const i of fotos) {
    salida.push({
      unbreakable: true,
      stack: [
        { image: imagenes.get(i.src)!, width: fotos.length > 1 ? 360 : 516, alignment: 'center', margin: [0, 12, 0, 0] },
        { text: i.pie, fontSize: 8.5, italics: true, color: '#64748b', alignment: 'center', margin: [0, 3, 0, 0] },
      ],
    });
  }
  return salida;
}
