import { Injectable, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

export interface OpcionesConfirmar {
  titulo: string;
  mensaje?: string;
  // Que va a pasar al aceptar ("Eliminar", "Enviar correo"), no "Aceptar".
  aceptar: string;
  // Etiqueta del boton de no seguir, si «Cancelar» no encaja.
  cancelar?: string;
  // Boton rojo, y el foco inicial en Cancelar: para lo que borra o quita algo.
  peligroso?: boolean;
}

export interface OpcionElegir<T extends string = string> {
  valor: T;
  titulo: string;
  detalle?: string;
  deshabilitada?: boolean;
}

interface EstadoConfirmar extends OpcionesConfirmar {
  // Botones entre los que elegir, en vez del de aceptar.
  opciones?: OpcionElegir[];
  // Etiqueta del campo cuando ademas se pide un texto (obligatorio).
  campo?: string;
}

// Confirmaciones en un popup propio, en vez de confirm()/prompt() del
// navegador. El popup esta montado una sola vez, en AppComponent.
//   if (!(await this.confirm.confirmar({ ... }))) return;
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly estado = signal<EstadoConfirmar | null>(null);
  private resolver: ((texto: string | null) => void) | null = null;

  constructor() {
    // Salir de la pantalla (boton Atras, cierre por inactividad) equivale a cancelar.
    inject(Router).events.subscribe((e) => { if (e instanceof NavigationStart) this.responder(null); });
  }

  async confirmar(opciones: OpcionesConfirmar): Promise<boolean> {
    return (await this.abrir(opciones)) !== null;
  }

  // null si se cancela.
  pedirTexto(opciones: OpcionesConfirmar & { campo: string }): Promise<string | null> {
    return this.abrir(opciones);
  }

  // El valor elegido, o null si se cancela.
  elegir<T extends string>(datos: { titulo: string; mensaje?: string; opciones: OpcionElegir<T>[] }): Promise<T | null> {
    return this.abrir({ ...datos, aceptar: '' }) as Promise<T | null>;
  }

  // Lo llama el popup: el texto escrito ('' si no pedia ninguno) o null al cancelar.
  responder(texto: string | null): void {
    const resolver = this.resolver;
    this.resolver = null;
    this.estado.set(null);
    resolver?.(texto);
  }

  private abrir(estado: EstadoConfirmar): Promise<string | null> {
    this.responder(null); // nunca dos a la vez
    return new Promise((resolve) => {
      this.resolver = resolve;
      this.estado.set(estado);
    });
  }
}
