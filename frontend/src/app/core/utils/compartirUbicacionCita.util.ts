import { Cita } from '../models/models';
import { formatoAmPm } from './hora12.util';
import { extraerLatLng } from '../components/mapa-selector/mapa-selector.component';

function formatearFechaCorta(iso: string | null | undefined): string {
  if (!iso) return '';
  const [anio, mes, dia] = iso.substring(0, 10).split('-');
  return `${dia}/${mes}/${anio}`;
}

// video_vigente solo viene en los listados; recien creada, la cita no lo trae.
function puedeEnviarEnlaceVideo(c: Cita): boolean {
  return !!c.enlace_video && !c.enlace_video_bloqueado && c.video_vigente !== false;
}

// Solo tiene sentido ofrecer "compartir ubicacion" si hay a donde
// mandarlo (telefono del paciente, marcado explicitamente como que
// recibe WhatsApp) y que mandar (enlace de la sucursal) -- mismo
// criterio usado en citas.component.ts y dashboard.component.ts.
export function puedeCompartirUbicacionCita(c: Cita): boolean {
  if (!c.paciente_telefono || !c.paciente_acepta_whatsapp) return false;
  if (c.es_domicilio) return !!c.enlace_visita && !c.enlace_visita_bloqueado && c.visita_vigente !== false;
  return c.es_virtual ? puedeEnviarEnlaceVideo(c) : !!c.sucursal_google_maps_url;
}

// Para avisar de una fecha nueva basta con poder escribirle.
export function puedeAvisarPorWhatsapp(c: Cita): boolean {
  return !!c.paciente_telefono && !!c.paciente_acepta_whatsapp;
}

// wa.me abre WhatsApp Web/app con el mensaje precargado para ese numero
// -- no requiere API ni cuenta de WhatsApp Business.
export function whatsappUrlUbicacionCita(c: Cita, empresaNombre?: string | null, reprogramada = false): string {
  const telefono = (c.paciente_telefono || '').replace(/\D/g, '');

  const tipo = `${c.es_virtual ? 'consulta a distancia, por video,' : c.es_domicilio ? 'visita a domicilio' : 'cita'}${empresaNombre ? ` en ${empresaNombre}` : ''}`;

  const lineas = [
    reprogramada
      ? `Hola ${c.paciente_nombre}, tu ${tipo} cambió de fecha u hora. Estos son los *nuevos datos*:`
      : `Hola ${c.paciente_nombre}, te confirmamos los datos de tu ${tipo}:`,
    '',
    `Fecha: ${formatearFechaCorta(c.fecha)}`,
    `Hora: ${formatoAmPm(c.hora_inicio)}`,
    `Doctor: ${c.doctor_nombre}${c.especialidad_nombre ? ` (${c.especialidad_nombre})` : ''}`,
  ];
  if (c.es_virtual && c.enlace_video) {
    lineas.push(
      '', '*Entra a la videollamada AQUÍ:*', `${location.origin}/v/${c.enlace_video}`,
      '', c.es_urgencia ? 'Ya puedes entrar: solo te pedirá tu fecha de nacimiento.' : 'Se abre desde 15 minutos antes y te pedirá tu fecha de nacimiento.',
    );
    return `https://wa.me/${telefono}?text=${encodeURIComponent(lineas.join('\n'))}`;
  }
  if (c.es_domicilio && c.enlace_visita) {
    lineas.push(
      '', '*Confirma AQUÍ dónde te visitamos:*', `${location.origin}/m/${c.enlace_visita}`,
      '', 'Te pedirá tu fecha de nacimiento. El día de la visita verás ahí mismo por dónde viene el doctor.',
    );
    return `https://wa.me/${telefono}?text=${encodeURIComponent(lineas.join('\n'))}`;
  }
  if (c.es_virtual || c.es_domicilio) return `https://wa.me/${telefono}?text=${encodeURIComponent(lineas.join('\n'))}`;
  lineas.push(`Sucursal: ${c.sucursal_nombre}`);
  if (c.sucursal_direccion) lineas.push(c.sucursal_direccion);
  if (c.sucursal_hora_apertura && c.sucursal_hora_cierre) {
    lineas.push(`Horario de atencion de la sucursal: ${formatoAmPm(c.sucursal_hora_apertura)} - ${formatoAmPm(c.sucursal_hora_cierre)}`);
  }
  if (c.sucursal_telefono) {
    lineas.push(`Telefono: ${c.sucursal_telefono}${c.sucursal_acepta_whatsapp ? ' (WhatsApp)' : ''}`);
  }
  if (c.sucursal_google_maps_url) lineas.push('', `Ubicacion (Google Maps): ${c.sucursal_google_maps_url}`);

  // Waze es muy usado en la region junto a Google Maps -- si se puede
  // extraer lat/lng del enlace guardado, se ofrece tambien el link
  // directo para abrir la navegacion en Waze.
  const coords = extraerLatLng(c.sucursal_google_maps_url);
  if (coords) {
    lineas.push(`Abrir con Waze: https://waze.com/ul?ll=${coords[0]},${coords[1]}&navigate=yes`);
  }

  return `https://wa.me/${telefono}?text=${encodeURIComponent(lineas.join('\n'))}`;
}
