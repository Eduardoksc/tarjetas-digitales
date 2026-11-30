// /caja/<id>?k=<clave_caja>: página del empleado para sumar sellos de "Mis premios", entregar el obsequio y, con
// cumpleaños (B38), ver la lista del mes y marcar el regalo entregado.
// Sin la clave correcta no muestra nada. Diez claves equivocadas en una hora bloquean ese celular por el resto de la hora.
import { slugValido } from '../../servidor/contador.js';
import { claveValida, paginaAviso } from '../../servidor/panel.js';
import { codigoValido, datosCaja } from '../../servidor/premios.js';
import { MESES, accionCumpleFila, anioColombia, buscarCumple, listaCumple, mesColombia } from '../../servidor/cumple.js';
import {
  anotarFallo, bloqueado, borrarCelular, cabecerasCaja, celularDe, celularValido, codigoDeCelular, consultar, deshacer, entregar, guardarCelular, paginaCaja, pareceCelular, sumar,
} from '../../servidor/caja.js';

const NO_VALIDO = ['Enlace no válido', 'Revisa que copiaste el enlace completo que te enviamos.', 404];
const BLOQUEADO = ['Demasiados intentos', 'Espera una hora e intenta de nuevo con el enlace correcto.', 429];

// Revisa el enlace y la clave. Devuelve { id, clave, reglas } o una Response de error.
async function entrar(context) {
  const { request, env, params } = context;
  const id = String(params.id ?? '').toLowerCase();
  const clave = new URL(request.url).searchParams.get('k') ?? '';
  if (!slugValido(id) || !clave) return paginaAviso(...NO_VALIDO);
  const db = env.CONTADOR;
  if (await bloqueado(db, request, id)) return paginaAviso(...BLOQUEADO);
  const reglas = await datosCaja(env, request, id);
  if (!reglas) return paginaAviso(...NO_VALIDO); // negocio sin premios ni cumpleaños: no se escribe nada en la base
  if (!(await claveValida(reglas, clave))) {
    await anotarFallo(db, request, id);
    return paginaAviso(...NO_VALIDO);
  }
  if (!db) return paginaAviso('Caja en preparación', 'Todavía no está conectada la base de datos de los sellos.', 503);
  return { id, clave, reglas, db };
}

const pagina = (datos, status = 200) => new Response(paginaCaja(datos), { status, headers: cabecerasCaja() });

// Cumpleaños del mes en curso (B38). null si el negocio no tiene cumpleaños.
async function datosCumpleMes(e, buscado = null) {
  if (!e.reglas.cumple) return null;
  const mes = mesColombia();
  const lista = await listaCumple(e.db, e.id, mes);
  return { mes, anio: anioColombia(), nomMes: MESES[mes - 1], lista, buscado: buscado && { ...buscado, nomMes: MESES[buscado.mes - 1] } };
}

const conCumple = async (e, extra = {}, status = 200, buscado = null) =>
  pagina({ id: e.id, clave: e.clave, reglas: e.reglas, cumple: await datosCumpleMes(e, buscado), ...extra }, status);

export async function onRequestGet(context) {
  const e = await entrar(context);
  if (e instanceof Response) return e;
  return conCumple(e);
}

// Acciones de cumpleaños: buscar por celular y marcar o desmarcar el regalo (por número de fila)
async function accionCumpleCaja(context, e, accion, form) {
  if (!e.reglas.cumple) return conCumple(e, { resultado: { tipo: 'aviso', texto: 'Este negocio no tiene cumpleaños.' } }, 400);
  if (accion === 'cumple_buscar') {
    // En pantalla el celular sale como 300 ••• 4567: sin límite, probar los 1.000 números que faltan lo revelaría.
    // Diez búsquedas sin resultado en una hora bloquean la búsqueda en esa conexión (contador aparte del de la clave).
    const limite = 'cumple-buscar:' + e.id;
    const espera = { resultado: { tipo: 'aviso', texto: 'Demasiadas búsquedas sin resultado. Espera una hora o busca a la persona en la lista.' } };
    if (await bloqueado(e.db, context.request, limite)) return conCumple(e, espera, 429);
    const telefono = celularValido(form.get('tel'));
    if (!telefono) return conCumple(e, { resultado: { tipo: 'aviso', texto: 'Ese celular no es válido. Escribe los 10 números, como 300 123 4567.' } }, 400);
    const p = await buscarCumple(e.db, e.id, telefono);
    if (!p) {
      await anotarFallo(e.db, context.request, limite);
      return conCumple(e, { resultado: { tipo: 'aviso', texto: 'Ese celular no está inscrito en cumpleaños.' } }, 404);
    }
    return conCumple(e, {}, 200, p);
  }
  let resultado;
  try {
    resultado = await accionCumpleFila(e.db, e.id, accion === 'cumple_canjear' ? 'canjear' : 'quitar', form.get('fila'), anioColombia());
  } catch (err) {
    console.log('caja cumple: ' + err.message);
    resultado = { tipo: 'aviso', texto: 'No se pudo guardar. Intenta de nuevo en un momento.' };
  }
  return conCumple(e, { resultado });
}

export async function onRequestPost(context) {
  const { request } = context;
  // Rechaza formularios enviados desde otro sitio. Con "no-referrer" el navegador manda Origin: null desde esta misma
  // página, así que null se acepta: la protección de fondo es que la clave va en la dirección del formulario.
  const origen = request.headers.get('origin');
  if (origen && origen !== 'null' && origen !== new URL(request.url).origin) return paginaAviso('No permitido', 'Abre la caja desde su enlace.', 403);
  const e = await entrar(context);
  if (e instanceof Response) return e;

  let form;
  try {
    form = await request.formData();
  } catch {
    return conCumple(e, {}, 400);
  }
  const accion = String(form.get('accion') ?? 'sumar');
  if (['cumple_buscar', 'cumple_canjear', 'cumple_quitar'].includes(accion)) return accionCumpleCaja(context, e, accion, form);
  if (!Number.isInteger(e.reglas.meta)) return conCumple(e, { resultado: { tipo: 'aviso', texto: 'Acción no válida.' } }, 400);
  const escrito = form.get('codigo');
  let codigo = codigoValido(escrito);
  // B36: si el empleado escribió un celular, se busca la tarjeta que tiene guardado ese número
  if (!codigo && pareceCelular(escrito)) {
    const telefono = celularValido(escrito);
    codigo = telefono ? await codigoDeCelular(e.db, e.id, telefono).catch(() => null) : null;
    if (!codigo) {
      const resultado = { tipo: 'aviso', texto: 'Ese celular no tiene una tarjeta guardada. Pídele al cliente su código.' };
      return conCumple(e, { resultado }, 404);
    }
  }
  if (!codigo) {
    const resultado = { tipo: 'aviso', texto: 'Ese código no es válido. Son 6 letras y números, como K7Q 42X (sin 0, O, 1, I ni L), o escribe el celular del cliente.' };
    return conCumple(e, { resultado }, 400);
  }

  let resultado;
  try {
    if (accion === 'consultar') resultado = await consultar(e.db, e.id, codigo);
    else if (accion === 'entregar') resultado = await entregar(e.db, e.id, codigo, e.reglas);
    else if (accion === 'deshacer') resultado = await deshacer(e.db, e.id, codigo, e.reglas);
    else if (accion === 'celular') resultado = await guardarCelular(e.db, e.id, codigo, form.get('celular'), form.get('autorizo') === 'si');
    else if (accion === 'borrar_celular') resultado = await borrarCelular(e.db, e.id, codigo);
    else resultado = await sumar(e.db, e.id, codigo, e.reglas, form.get('valor'));
  } catch (err) {
    console.log('caja: ' + err.message);
    resultado = { tipo: 'aviso', texto: 'No se pudo guardar. Intenta de nuevo en un momento.' };
  }
  const celular = await celularDe(e.db, e.id, codigo).catch(() => null);
  return conCumple(e, { resultado, codigo, celular, origen: new URL(request.url).origin });
}
