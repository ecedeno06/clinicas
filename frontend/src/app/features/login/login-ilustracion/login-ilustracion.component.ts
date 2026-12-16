import { Component } from '@angular/core';

// Panel decorativo del login: solo SVG y CSS (sin imagenes que descargar).
// Las animaciones se apagan con prefers-reduced-motion.
@Component({
  selector: 'app-login-ilustracion',
  standalone: true,
  templateUrl: './login-ilustracion.component.html',
  styleUrl: './login-ilustracion.component.css',
})
export class LoginIlustracionComponent {
  readonly ventanas = [0, 1, 2].flatMap((fila) =>
    [0, 1, 2, 3].map((col) => ({ x: 304 + col * 30, y: 190 + fila * 32, retraso: `${-((fila * 5 + col * 3) % 7)}s` }))
  );
  readonly cruces = [
    { x: 70, y: 330, retraso: '0s' }, { x: 190, y: 360, retraso: '-3s' }, { x: 275, y: 300, retraso: '-6s' },
    { x: 455, y: 320, retraso: '-1.5s' }, { x: 560, y: 350, retraso: '-4.5s' }, { x: 655, y: 310, retraso: '-7.5s' },
  ];
}
