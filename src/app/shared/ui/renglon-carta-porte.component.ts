import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { TEXTO_PRUEBAS_CARTA_PORTE } from '../../core/api/carta-porte.modelos';
import { Viaje } from '../../core/api/operador-api.modelos';
import { CartaPorteService, ResultadoAbrir } from '../../core/carta-porte/carta-porte.service';
import { MensajesService } from '../../core/mensajes/mensajes.service';

/** Qué se dice si no se pudo abrir (qué pasó y qué hacer). */
export const MENSAJE_ABRIR_CARTA_PORTE: Readonly<
  Record<Exclude<ResultadoAbrir, 'abierta'>, string>
> = {
  'sin-senal': 'Sin señal: la Carta Porte se descargará sola cuando haya señal.',
  'no-timbrada': 'La Carta Porte todavía no está timbrada. Pídala a la oficina.',
  'no-disponible':
    'La Carta Porte ya no está disponible en la app para esta salida. Pídala a la oficina.',
  error: 'No se pudo abrir la Carta Porte. Intente de nuevo; si sigue igual, pídala a la oficina.',
};

/**
 * Renglón "Carta Porte" de un viaje cargado (contrato 13f), como el de "Hoja de ruta": abre el PDF SIN IMPORTES
 * guardado en el teléfono (sirve sin señal). Con Carta Porte de pruebas, "PRUEBAS, sin validez fiscal". Sin timbrar,
 * pide acudir a la oficina. Si la salida ya cerró, no se muestra.
 */
@Component({
  selector: 'app-renglon-carta-porte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let v = vista();
    @switch (v.tipo) {
      @case ('timbrada') {
        <button
          type="button"
          class="renglon-enlace carta-porte"
          [class.btn-ocupado]="abriendo()"
          [attr.aria-busy]="abriendo()"
          (click)="abrir()"
        >
          <span class="cp-textos">
            <span class="cp-titulo">Carta Porte</span>{{ ' ' }}
            @if (v.esDePruebas) {
              <span class="chip chip-pendiente cp-pruebas">{{ PRUEBAS }}</span>{{ ' ' }}
            }
            @if (!v.guardada) {
              <span class="cp-detalle">Guardándola en el teléfono para verla sin señal…</span>
            }
          </span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      }
      @case ('no-timbrada') {
        <p class="cp-aviso no-timbrada">
          La Carta Porte todavía no está timbrada. Pídala a la oficina.
        </p>
      }
      @case ('sin-senal') {
        <p class="cp-aviso sin-senal">
          Carta Porte: sin señal. Se descargará sola cuando haya señal.
        </p>
      }
      @case ('error') {
        <p class="cp-aviso error">
          No se pudo consultar la Carta Porte. Se intentará de nuevo con señal.
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .carta-porte {
      width: 100%;
      padding-top: 6px;
      padding-bottom: 6px;
      border-right: 0;
      border-bottom: 0;
      border-left: 0;
      background: transparent;
      color: var(--c-primario);
      text-align: left;
      cursor: pointer;
    }
    .cp-textos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
      min-width: 0;
    }
    .cp-pruebas {
      font-size: var(--texto-chico);
    }
    .cp-detalle {
      flex-basis: 100%;
      color: var(--c-texto-suave);
      font-size: var(--texto-chico);
      font-weight: 500;
    }
    .cp-aviso {
      margin: 0;
      padding: 12px 16px;
      border-top: 1px solid var(--c-borde);
      color: var(--c-texto-suave);
      font-size: var(--texto-chico);
      font-weight: 600;
    }
  `,
})
export class RenglonCartaPorteComponent {
  readonly viaje = input.required<Viaje>();
  readonly salidaId = input.required<string>();

  private readonly servicio = inject(CartaPorteService);
  private readonly mensajes = inject(MensajesService);
  protected readonly PRUEBAS = TEXTO_PRUEBAS_CARTA_PORTE;
  protected readonly vista = computed(() => this.servicio.vista(this.viaje().id));
  protected readonly abriendo = signal(false);
  /** Se vuelve a consultar si cambia el viaje, la salida o el estatus (p. ej. la oficina lo canceló). */
  private readonly clave = computed(
    () => `${this.viaje().id}|${this.salidaId()}|${this.viaje().estatus}`,
  );

  constructor() {
    effect(() => {
      this.clave();
      untracked(() => void this.servicio.consultar(this.viaje(), this.salidaId()));
    });
  }

  protected async abrir(): Promise<void> {
    if (this.abriendo()) return;
    this.abriendo.set(true);
    try {
      const r = await this.servicio.abrir(this.viaje().id);
      if (r !== 'abierta')
        this.mensajes.mostrar(
          MENSAJE_ABRIR_CARTA_PORTE[r],
          r === 'error' ? 'error' : 'aviso',
          8000,
        );
    } finally {
      this.abriendo.set(false);
    }
  }
}
