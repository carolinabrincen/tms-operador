import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { normalizarCelular } from '../../shared/utils/acceso.util';
import { OPERADOR_API } from '../api/operador-api';
import { HojaRutaService } from '../hoja-ruta/hoja-ruta.service';
import { AsignacionService } from '../viaje/asignacion.service';
import { ColaEvidenciasService } from '../evidencias/cola-evidencias.service';
import { ColaReportesService } from '../reportes/cola-reportes.service';
import { CartaPorteService } from '../carta-porte/carta-porte.service';
import { AlmacenSesion } from './almacen-sesion';

/** Entrar y salir. El PIN solo pasa a la API; no se guarda en ningún lado. */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly api = inject(OPERADOR_API);
  private readonly almacen = inject(AlmacenSesion);
  private readonly cola = inject(ColaReportesService);
  private readonly fotos = inject(ColaEvidenciasService);
  private readonly asignacion = inject(AsignacionService);
  private readonly hojaRuta = inject(HojaRutaService);
  private readonly cartaPorte = inject(CartaPorteService);
  private readonly router = inject(Router);

  readonly sesion = this.almacen.sesion;

  /** Rechaza con ErrorApiOperador si no se pudo (credenciales, sin conexión…). */
  async entrar(celular: string, pin: string): Promise<void> {
    const sesion = await this.api.iniciarSesion(normalizarCelular(celular), pin);
    this.almacen.guardar(sesion);
    // Si quedaron reportes pendientes de este operador (de una sesión anterior), se envían ya.
    void this.cola.procesar();
    void this.fotos.procesar();
  }

  /**
   * Cierra la sesión: avisa al servidor (solo esta sesión) y borra token y refresh, las copias del viaje y de la hoja de
   * ruta, los PDF de la Carta Porte y el perfil.
   * La API limita la espera al servidor; sin señal se sale igual. Los reportes y las fotos se quedan en el teléfono y
   * los pendientes se envían cuando ese operador vuelva a entrar.
   */
  async salir(): Promise<void> {
    try {
      await this.api.cerrarSesion();
    } catch {
      // Aunque falle, se sale igual (no hay nada que mostrar al operador).
    }
    this.asignacion.olvidar(this.almacen.operadorId());
    this.hojaRuta.olvidar(this.almacen.operadorId());
    // La Carta Porte guardada (datos fiscales del viaje) no se queda en el teléfono al salir.
    await this.cartaPorte.olvidar(this.almacen.operadorId()).catch(() => undefined);
    this.almacen.limpiar();
    await this.router.navigateByUrl('/acceso');
  }
}
