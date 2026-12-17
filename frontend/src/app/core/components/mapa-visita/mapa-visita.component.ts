import { Component, ElementRef, OnDestroy, afterNextRender, effect, inject, input, output } from '@angular/core';
import * as L from 'leaflet';
import { Punto } from '../../services/visitas.service';

const CENTRO_POR_DEFECTO: L.LatLngTuple = [8.9824, -79.5199]; // Ciudad de Panama

const pin = (color: string, dibujo: string) => L.divIcon({
  className: 'mapa-visita-pin',
  html: `<svg width="38" height="38" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" fill="${color}" stroke="#0f172a" stroke-width="0.6"/>
    <g transform="translate(6.9 4.9) scale(.425)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${dibujo}</g>
  </svg>`,
  iconSize: [38, 38],
  iconAnchor: [19, 36],
});
const ICONO_DOCTOR = pin('#0d9488', '<path d="M12 5v14M5 12h14"/>');
const ICONO_DESTINO = pin('#dc2626', '<path d="m3 11 9-8 9 8"/><path d="M5 10v11h14V10"/>');

// Mapa de una visita a domicilio: el destino y, si va en camino, el doctor y su
// ruta. Se reencuadra solo hasta que alguien lo mueve. Editable: el destino se
// pone tocando el mapa o arrastrando el pin.
@Component({
  selector: 'app-mapa-visita',
  standalone: true,
  template: '',
  styles: ':host { display: block; height: 300px; border-radius: 10px; overflow: hidden; }',
})
export class MapaVisitaComponent implements OnDestroy {
  readonly doctor = input<Punto | null>(null);
  readonly destino = input<Punto | null>(null);
  readonly trazo = input<[number, number][] | null>(null);
  readonly editable = input(false);
  readonly elegido = output<Punto>();

  private readonly caja = inject<ElementRef<HTMLElement>>(ElementRef);
  private mapa?: L.Map;
  private marcaDoctor?: L.Marker;
  private marcaDestino?: L.Marker;
  private linea?: L.Polyline;
  private movido = false;
  private puesto?: Punto; // el que se acaba de elegir a mano: no mueve el mapa

  constructor() {
    afterNextRender(() => {
      const calles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
      });
      const satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Tiles &copy; Esri', maxZoom: 19,
      });
      this.mapa = L.map(this.caja.nativeElement, { layers: [calles] }).setView(CENTRO_POR_DEFECTO, 12);
      L.control.layers({ Calles: calles, Satélite: satelite }).addTo(this.mapa);
      this.mapa.on('dragstart', () => (this.movido = true));
      this.caja.nativeElement.addEventListener('wheel', () => (this.movido = true), { passive: true });
      this.mapa.on('click', (e: L.LeafletMouseEvent) => { if (this.editable()) this.elegir(e.latlng); });
      this.dibujar();
    });
    effect(() => {
      this.doctor(); this.destino(); this.trazo(); this.editable();
      this.dibujar();
    });
  }

  ngOnDestroy(): void { this.mapa?.remove(); }

  private elegir(p: L.LatLng): void {
    this.puesto = { lat: p.lat, lng: p.lng };
    this.elegido.emit(this.puesto);
  }

  private marcar(marca: L.Marker | undefined, punto: Punto | null, opciones: L.MarkerOptions): L.Marker | undefined {
    if (!punto) { marca?.remove(); return undefined; }
    if (marca) return marca.setLatLng(punto);
    return L.marker(punto, { keyboard: false, ...opciones }).addTo(this.mapa!);
  }

  private dibujar(): void {
    if (!this.mapa) return;
    const [doctor, destino, trazo] = [this.doctor(), this.destino(), this.trazo()];
    this.marcaDoctor = this.marcar(this.marcaDoctor, doctor, { icon: ICONO_DOCTOR, title: 'Doctor', zIndexOffset: 1000 });
    const nueva = !this.marcaDestino;
    this.marcaDestino = this.marcar(this.marcaDestino, destino, { icon: ICONO_DESTINO, title: 'Lugar de la visita', draggable: true });
    if (nueva) this.marcaDestino?.on('dragend', () => this.elegir(this.marcaDestino!.getLatLng()));
    if (this.editable()) this.marcaDestino?.dragging?.enable(); else this.marcaDestino?.dragging?.disable();

    this.linea?.remove();
    this.linea = undefined;
    if (doctor && destino && trazo?.length) {
      // La ruta se pide cada dos minutos: se quita la parte que ya recorrio.
      const aqui = L.latLng(doctor);
      const distancias = trazo.map((p) => aqui.distanceTo(p));
      const desde = distancias.indexOf(Math.min(...distancias));
      this.linea = L.polyline([[doctor.lat, doctor.lng], ...trazo.slice(desde + 1), [destino.lat, destino.lng]], { color: '#2563eb', weight: 5, opacity: 0.8 }).addTo(this.mapa);
    }

    if (this.puesto && destino && this.puesto.lat === destino.lat && this.puesto.lng === destino.lng) return;
    this.puesto = undefined;
    if (this.movido && !this.editable()) return;
    const puntos = [doctor, destino].filter((p): p is Punto => !!p);
    if (puntos.length === 1) this.mapa.setView(puntos[0], 16);
    else if (puntos.length) this.mapa.fitBounds(L.latLngBounds(puntos.map((p) => [p.lat, p.lng])), { paddingTopLeft: [36, 50], paddingBottomRight: [36, 24], maxZoom: 16 });
  }
}
