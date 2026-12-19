import { Directive, ElementRef, HostListener, forwardRef, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

const MAX_DIGITOS = 9; // 9.999.999,99

// Campo de monto tipo caja registradora: alineado a la derecha y los digitos
// entran por la derecha (2 -> 0.02, 25 -> 0.25, 2500 -> 25.00). Borrar quita el
// ultimo. Vacio = null. Se lee del texto en cada "input" (no de las teclas):
// asi funciona igual con el teclado de Android, que no avisa que tecla fue.
// Uso: <input appMonto formControlName="precio" />
@Directive({
  selector: 'input[appMonto]',
  standalone: true,
  host: { type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'input-monto' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MontoDirective), multi: true }],
})
export class MontoDirective implements ControlValueAccessor {
  private readonly el = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private onChange: (v: number | null) => void = () => {};
  private onTouched: () => void = () => {};

  private static texto(centavos: number | null): string {
    if (centavos === null) return '';
    return (centavos / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  private mostrar(centavos: number | null): void {
    this.el.value = MontoDirective.texto(centavos);
    this.alFinal();
  }

  // El cursor siempre al final: los digitos solo entran por la derecha.
  @HostListener('focus') @HostListener('click') @HostListener('keyup')
  alFinal(): void {
    const n = this.el.value.length;
    if (document.activeElement === this.el) this.el.setSelectionRange(n, n);
  }

  @HostListener('input')
  alEscribir(): void {
    const digitos = this.el.value.replace(/\D/g, '').replace(/^0+/, '').slice(-MAX_DIGITOS);
    const centavos = digitos ? Number(digitos) : null;
    this.mostrar(centavos);
    this.onChange(centavos === null ? null : centavos / 100);
  }

  @HostListener('blur')
  alSalir(): void { this.onTouched(); }

  writeValue(valor: number | string | null): void {
    const n = valor === null || valor === undefined || valor === '' ? null : Number(valor);
    this.el.value = MontoDirective.texto(n === null || !Number.isFinite(n) ? null : Math.round(n * 100));
  }

  registerOnChange(fn: (v: number | null) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(d: boolean): void { this.el.disabled = d; }
}
