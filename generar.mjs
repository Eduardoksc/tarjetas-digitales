// generar.mjs
// Lee la hoja de Google Sheets (publicada como CSV) y crea UNA página lista por cada negocio.
//
// Uso local:   SHEET_CSV_FILE=ejemplo-negocios.csv node generar.mjs
// En GitHub:   lo ejecuta solo el robot (ver .github/workflows/publicar.yml)

import { readFile, writeFile, mkdir, rm, copyFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { createHash, pbkdf2Sync } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { MARCAS } from './iconos.mjs';

// ---------- Ajustes que puedes cambiar ----------
const SALIDA = 'dist';
// Las fotos de los datos de ejemplo van aparte, para no mezclarlas con las de los negocios reales (el ejemplo también usa 001)
const LOGOS_DIR = process.env.LOGOS_DIR ?? (/(^|[\\/])ejemplo-negocios\.csv$/.test(process.env.SHEET_CSV_FILE ?? '') ? 'ejemplo-logos' : 'logos');
const COLOR_DEFECTO = '#1f6f5c';
const TITULAR_DEFECTO = 'Nos encantó verte.';
const TEXTO_RESENAS_DEFECTO = '¿Cómo te fue? Cuéntanos tu experiencia'; // el botón ya dice "Calificar en Google"
const NOTA_RESENAS_DEFECTO = '20 segundos. Ayudas a que más gente nos encuentre.';
const MAX_TEXTO_BOTON = 16; // los botones cuadrados tienen poco espacio
const MAX_DETALLE = 30; // subtítulo bajo el texto del botón ("Únete y acumula puntos")
const MAX_ETIQUETA = 10; // etiqueta pequeña en la esquina ("Nuevo")
// Fondo que se queda quieto mientras se baja por la página (columna lienzo)
const LIENZOS = ['formas', 'puntos', 'arcos'];
const ULTIMO_BOTON_EXTRA = 9; // botones adicionales: boton4 a boton9. Con catálogo y WhatsApp son 8 acciones como máximo
const BOTONES_EXTRA = Array.from({ length: ULTIMO_BOTON_EXTRA - 3 }, (_, i) => String(i + 4)); // ['4', '5', … '9']
const MENSAJE_DEFECTO = 'Hola, vi su tarjeta y quisiera más información.';
const PIE_TEXTO = process.env.PIE_TEXTO ?? ''; // ej: "Tarjeta digital por E.S.C"
const PIE_URL = process.env.PIE_URL ?? ''; // ej: "https://tudominio.co"
// Contador propio (opcional): dirección donde corre en Cloudflare, ej. https://t.fides-link.com.
// Con ella, cada botón web pasa por <CONTADOR_URL>/ir/<id>/<botón>, que suma el toque y lleva al enlace real.
const CONTADOR_URL = (process.env.CONTADOR_URL ?? '').trim().replace(/\/+$/, '');
// Dirección pública del sitio, para la imagen de la vista previa al compartir (WhatsApp, Facebook…).
// Sale de la variable SITIO_URL (https://t.fides-link.com). Sin ella no hay respaldo: GitHub Pages ya no se usa.
const SITIO_URL = (process.env.SITIO_URL ?? '').trim();
const CAJA_LOGO = { w: 200, h: 80 }; // tamaño máximo en pantalla (px) donde se ajusta cada logo
const LOGO_MAX_PX = 800; // tamaño máximo del archivo de logo que se publica
const LOGO_MIN_PX = 300; // por debajo de esto se avisa que se verá borroso
const PLANTILLAS = { mostrador: 'plantilla.html', premium: 'plantilla-premium.html' }; // columna "estilo" de la hoja
// ------------------------------------------------

const advertencias = [];
const avisar = (msg) => {
  advertencias.push(msg);
  console.warn('  ⚠ ' + msg);
};
const fallar = (msg) => {
  console.error('\n✖ ' + msg + '\n');
  process.exit(1);
};

// sharp recorta y ajusta los logos. Si no está instalado, el sistema sigue funcionando sin él.
let sharp = null;
try {
  sharp = (await import('sharp')).default;
} catch {
  console.warn('  ⚠ No se encontró "sharp": los logos se publicarán sin recorte automático (npm install lo instala).');
}

// ---------- Utilidades ----------
const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const normalizar = (s) =>
  s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

function parsearCSV(texto) {
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  const filas = [];
  let fila = [];
  let campo = '';
  let entreComillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (entreComillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else entreComillas = false;
      } else campo += c;
    } else if (c === '"') entreComillas = true;
    else if (c === ',') {
      fila.push(campo);
      campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo);
      campo = '';
      filas.push(fila);
      fila = [];
    } else campo += c;
  }
  if (campo !== '' || fila.length) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas; // incluye filas vacías para conservar el número de fila de la hoja (se quitan después)
}

const filaVacia = (f) => !f.some((x) => (x ?? '').trim() !== '');

// Solo acepta páginas web. Teléfono y correo solo se aceptan en los botones adicionales: ver enlaceBoton().
function urlSegura(valor) {
  const v = (valor ?? '').trim();
  if (!v) return '';
  // Otro esquema (mailto:, tel:, javascript:…). "ejemplo.com:8080" no es un esquema, es un puerto.
  if (!/^https?:\/\//i.test(v) && /^[a-z][a-z0-9+.-]*:(?!\d{1,5}(?:[/?#]|$))/i.test(v)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null; // "usuario@ejemplo.com" abriría ejemplo.com, no un correo
    if (/^[\d.]+$/.test(u.hostname)) return null; // un número suelto se convierte en una dirección IP que no lleva a ninguna parte
    if (!/^[^.]+(\.[^.]+)+$/.test(u.hostname)) return null; // sin dominio real (ej. una palabra como "Sedes" escrita en vez del enlace)
    u.protocol = 'https:';
    return u.href;
  } catch {
    return null;
  }
}

// Teléfono para llamar: "tel:+573001234567" o null. Sin +, solo números de Colombia:
// celular (3…) o fijo (60…) de 10 dígitos, con o sin 57, y líneas 018000. Con +, cualquier país (8 a 15 dígitos).
function enlaceLlamada(valor) {
  const v = valor.trim();
  if (!/^\+?[\d\s().-]+$/.test(v)) return null;
  const d = v.replace(/\D/g, '');
  const conMas = v.startsWith('+');
  if (!conMas && /^018000\d{6}$/.test(d)) return 'tel:' + d;
  if (!conMas && /^(3\d{9}|60\d{8})$/.test(d)) return 'tel:+57' + d;
  if (/^57(3\d{9}|60\d{8})$/.test(d)) return 'tel:+' + d;
  if (conMas && !d.startsWith('57') && /^[1-9]\d{7,14}$/.test(d)) return 'tel:+' + d;
  return null;
}

// Correo: "mailto:hola@ejemplo.com" o null. Sin asunto ni copias ocultas (?bcc=…), para que nadie los cuele.
function enlaceCorreo(valor) {
  const v = valor.trim();
  if (v.length > 254) return null;
  return /^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i.test(v) ? 'mailto:' + v : null;
}

// Formulario a WhatsApp: "formulario: Opción 1 | Opción 2 | Opción 3" en botonN_url.
// Devuelve la lista de opciones (puede ir vacía: entonces el motivo se escribe), o null si no es un formulario.
const MAX_OPCIONES = 6;
function opcionesFormulario(valor) {
  const m = (valor ?? '').trim().match(/^formulario\s*(?::(.*))?$/is);
  if (!m) return null;
  return (m[1] ?? '').split(/[|\n]/).map((x) => x.trim()).filter(Boolean);
}

// Campos propios del formulario (columna botonN_campos): un campo por renglón o separados por ";".
//   "Tipo de misa (desplegable): Comunitaria | Particular" → lista desplegable
//   "Intención: Eterno descanso | Acción de gracias"      → opciones en botones grandes
//   "Servicio (comentario, corte o tintura): Pelo | Manicura" → al elegir, sale una casilla para contar más, con ese ejemplo
//   "(opcional)" quita la obligación. El tipo sale del nombre ("Fecha y hora" → calendario con reloj)
//   o de una palabra entre paréntesis o corchetes: (fecha), (hora), (fecha y hora), (número), (teléfono), (correo), (texto largo), (texto).
const MAX_CAMPOS = 8;
const MAX_OPCIONES_LISTA = 12;
const MARCAS_CAMPO = {
  opcional: 'opcional', desplegable: 'desplegable', lista: 'desplegable', botones: 'botones',
  fecha: 'date', hora: 'time', fecha_y_hora: 'datetime-local', numero: 'numero', telefono: 'tel', celular: 'tel',
  correo: 'email', texto_largo: 'largo', texto: 'text',
};
function tipoPorNombre(nombre) {
  const n = normalizar(nombre);
  if (/fecha/.test(n) && /hora/.test(n)) return 'datetime-local';
  if (/(^|_)(fecha|dia)(_|$)/.test(n)) return 'date';
  if (/(^|_)hora(_|$)/.test(n)) return 'time';
  if (/telefono|celular|whatsapp/.test(n)) return 'tel';
  if (/correo|e_?mail/.test(n)) return 'email';
  if (/intencion|detalle|mensaje|observacion|comentario|descripcion/.test(n)) return 'largo';
  return 'text';
}
function camposFormulario(texto, donde) {
  const lineas = texto.split(/[\n;]/).map((x) => x.trim()).filter(Boolean);
  if (lineas.length > MAX_CAMPOS) avisar(`${donde} tiene ${lineas.length} campos; se usan los primeros ${MAX_CAMPOS}. Un formulario largo cansa al cliente.`);
  return lineas.slice(0, MAX_CAMPOS).map((linea) => {
    let opciones = [];
    const dp = linea.indexOf(':');
    // Solo hay opciones si van separadas por | o si el campo dice (desplegable) o (botones): "Hora: 7 a. m." es solo un nombre
    if (dp > 0 && linea.slice(dp + 1).trim() && (linea.includes('|', dp) || /[([]\s*(desplegable|lista|botones)\s*[)\]]/i.test(linea.slice(0, dp)))) {
      opciones = [...new Set(linea.slice(dp + 1).split('|').map((x) => x.trim()).filter(Boolean))];
      linea = linea.slice(0, dp);
    }
    let opcional = false, forma = '', tipo = '', comentario = null;
    linea = linea.replace(/[([]([^)\]]+)[)\]]/g, (todo, palabra) => {
      const nota = opciones.length && palabra.match(/^\s*comentario(?:\s*,\s*(.*))?\s*$/i);
      if (nota) {
        comentario = (nota[1] ?? '').trim().slice(0, 60);
        return '';
      }
      const m = MARCAS_CAMPO[normalizar(palabra).replace(/^_+|_+$/g, '')];
      if (!m) return todo; // un paréntesis normal, como "Nombre (completo)", se queda
      if (m === 'opcional') opcional = true;
      else if (m === 'desplegable' || m === 'botones') forma = m;
      else tipo = m;
      return '';
    }).replace(/\s+/g, ' ').trim();
    if (opciones.length) {
      tipo = forma || 'botones';
      const max = tipo === 'botones' ? MAX_OPCIONES : MAX_OPCIONES_LISTA;
      if (opciones.length > max) avisar(`${donde}: "${linea}" tiene ${opciones.length} opciones; se usan las primeras ${max}.${tipo === 'botones' ? ' Con muchas, escribe (desplegable) después del nombre.' : ''}`);
      opciones = opciones.slice(0, max);
      if (tipo === 'botones') for (const o of opciones) if (o.length > 24) avisar(`${donde}: la opción "${o.slice(0, 24)}…" es larga (${o.length} letras); en el botón caben unas 24.`);
    } else {
      if (forma === 'desplegable') avisar(`${donde}: "${linea}" dice (desplegable) pero no tiene opciones. Escríbelas después de dos puntos, separadas por |.`);
      tipo = tipo || tipoPorNombre(linea);
    }
    return { etiqueta: linea || 'Dato', enMensaje: linea || 'Dato', tipo, opciones, opcional, comentario };
  });
}
// Opciones en botonN_url y, además, preguntas propias en botonN_campos: antes las opciones se perdían sin aviso.
// Van a la pregunta que las espera ("Servicio", "Motivo"…, si está sin opciones) o, si no hay, a una nueva al comienzo.
const PIDE_OPCIONES = /^(servicios?|motivos?|tratamientos?|opcion(es)?|que_necesitas|(tipo_de_|que_)servicio)$/;
function unirOpciones(campos, opciones, donde) {
  const [motivo] = camposPorDefecto(opciones, donde);
  if (!motivo.opciones.length || campos.some((c) => motivo.opciones.every((o) => c.opciones.includes(o)))) return campos;
  const espera = campos.find((c) => c.tipo === 'text' && PIDE_OPCIONES.test(normalizar(c.etiqueta)));
  if (espera) {
    Object.assign(espera, { tipo: 'botones', opciones: motivo.opciones });
    return campos;
  }
  if (campos.length >= MAX_CAMPOS) {
    avisar(`${donde} ya tiene ${MAX_CAMPOS} preguntas: no caben las opciones "${motivo.opciones.join(' | ')}".`);
    return campos;
  }
  return [{ ...motivo, enMensaje: motivo.etiqueta, pos: undefined }, ...campos];
}
// Sin botonN_campos: motivo (en botones, o para escribir si no hay opciones), nombre y detalle.
// En el mensaje van en el orden de siempre: nombre, motivo, detalle.
function camposPorDefecto(opciones, donde) {
  if (opciones.length > MAX_OPCIONES) avisar(`${donde} tiene ${opciones.length} opciones; se muestran las primeras ${MAX_OPCIONES}.`);
  const lista = [...new Set(opciones)].slice(0, MAX_OPCIONES);
  for (const o of lista) if (o.length > 24) avisar(`${donde}: la opción "${o.slice(0, 24)}…" es larga (${o.length} letras); en el botón caben unas 24.`);
  return [
    { etiqueta: lista.length ? '¿Qué necesitas?' : 'Motivo', enMensaje: 'Motivo', tipo: lista.length ? 'botones' : 'text', opciones: lista, opcional: false, pos: 1 },
    { etiqueta: 'Nombre', enMensaje: 'Nombre', tipo: 'text', opciones: [], opcional: false, pos: 0 },
    { etiqueta: 'Detalle o fecha', enMensaje: 'Detalle', tipo: 'largo', opciones: [], opcional: true, pos: 2 },
  ];
}

// Enlace de un botón adicional: página web, teléfono o correo. Acepta también el número o el correo sin "tel:" ni "mailto:".
function enlaceBoton(valor) {
  const v = (valor ?? '').normalize('NFKC').trim(); // NFKC convierte el "＠" ancho de algunos teclados en "@"
  if (!v) return '';
  if (/^tel:/i.test(v)) return enlaceLlamada(v.slice(4));
  if (/^mailto:/i.test(v)) return enlaceCorreo(v.slice(7));
  if (/^\+?[\d\s().-]+$/.test(v)) return enlaceLlamada(v);
  if (/^[^/?#:\s]+@[^/?#:\s]+$/.test(v)) return enlaceCorreo(v);
  return urlSegura(v);
}

// ---------- Colores ----------
function colorHex(valor) {
  const v = (valor ?? '').trim();
  if (!v) return COLOR_DEFECTO;
  const m = v.match(/^#?([0-9a-f]{6})$/i);
  return m ? '#' + m[1].toLowerCase() : null;
}

const hexARgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbAHex = (rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
// Mezcla un color con blanco: cantidad 0 = color puro, 1 = blanco
const aclarar = (hex, cantidad) => rgbAHex(hexARgb(hex).map((c) => c + (255 - c) * cantidad));

// Mezcla un color con negro: cantidad 0 = color puro, 1 = negro
const oscurecer = (hex, cantidad) => rgbAHex(hexARgb(hex).map((c) => c * (1 - cantidad)));

// Tono del primer botón: un poco más profundo que el fondo (menos en colores claros, para que no se vean apagados)
const tonoFuerte = (hex) => oscurecer(hex, textoSobre(hex) === TEXTO_OSCURO ? 0.1 : 0.22);

// Elige texto blanco u oscuro según qué tan claro es el color del negocio.
// El texto oscuro es negro puro: con el corte en 0.179, blanco o negro siempre dan al menos 4.58:1 (AA).
// Con #111111 había colores (luminancia entre 0.179 y 0.19) donde ninguno de los dos llegaba a 4.5:1.
const TEXTO_OSCURO = '#000000';
function textoSobre(hex) {
  const [r, g, b] = hexARgb(hex)
    .map((c) => c / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.179 ? TEXTO_OSCURO : '#ffffff';
}

const luminancia = (hex) => {
  const [r, g, b] = hexARgb(hex).map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
// Oscurece el color poco a poco hasta que se lea sobre el fondo (3:1 para íconos y líneas, 4.5:1 para texto)
function legibleSobre(hex, fondo, minimo) {
  let c = hex;
  for (let i = 1; contraste(c, fondo) < minimo && i <= 20; i++) c = oscurecer(hex, i * 0.05);
  return c;
}
const distanciaColor = (a, b) => Math.hypot(...hexARgb(a).map((c, i) => c - hexARgb(b)[i]));
// Mezcla dos colores: t = 0 da el primero, t = 1 el segundo
const mezclar = (a, b, t) => rgbAHex(hexARgb(a).map((c, i) => c + (hexARgb(b)[i] - c) * t));

// Paleta de la tarjeta: el color de la marca va arriba y el resto, sobre un fondo claro neutro y tarjetas blancas.
function paletaMarca(marca, secundario) {
  const acento = legibleSobre(secundario, '#ffffff', 3); // estrellas y botón de la reseña, sobre el tiquete blanco
  const tinte = mezclar('#ffffff', marca, 0.1); // círculo de los íconos del mosaico
  return {
    tinta: mezclar('#17150f', marca, 0.12),
    gris: legibleSobre(mezclar('#6b655a', marca, 0.25), '#ffffff', 4.6),
    acento,
    acentoTexto: textoSobre(acento),
    tinte,
    iconoMosaico: legibleSobre(marca, tinte, 3),
    sombra: oscurecer(marca, 0.5),
    // Lienzo de fondo: suave para no competir con las piezas blancas ni bajar el contraste del pie
    lienzoSuave: mezclar('#f5f5f4', marca, 0.12),
    lienzoTrazo: mezclar('#f5f5f4', marca, 0.26),
  };
}

function telefono(valor) {
  let d = (valor ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 && d.startsWith('3')) d = '57' + d; // celular colombiano sin indicativo
  if (d.length < 11 || d.length > 15) return null;
  return d;
}

const slugValido = (s) => /^[a-z0-9][a-z0-9-]*$/.test(s);

// ---------- Íconos (trazo simple, sin descargar nada) ----------
const ICONOS = {
  resenas:
    '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3"/>',
  catalogo:
    '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  enlace:
    '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  camara:
    '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
  menu: '<path d="M6 3v5a2 2 0 0 0 4 0V3M8 10v11"/><path d="M17.5 21V3c-2.3 1.3-3.5 3.8-3.5 7.5V13h3.5"/>',
  domicilio: '<path d="M5 8.5h14l-1.2 11a1.5 1.5 0 0 1-1.5 1.3H7.7a1.5 1.5 0 0 1-1.5-1.3z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
  tienda: '<path d="M4.5 10.5V20h15v-9.5"/><path d="M3 4h18l1 4a2.5 2.5 0 0 1-5 .5 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0A2.5 2.5 0 0 1 2 8z"/><path d="M10 20v-5h4v5"/>',
  reservas: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M9 15.2l2 2 4-4"/>',
  llamar: '<path d="M5.2 4h3.3l1.6 4.4-2.1 1.4a11 11 0 0 0 6.2 6.2l1.4-2.1 4.4 1.6v3.3a1.6 1.6 0 0 1-1.7 1.6A16 16 0 0 1 3.6 5.7 1.6 1.6 0 0 1 5.2 4z"/>',
  horario: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  promos: '<path d="M3.5 12.4V4.5a1 1 0 0 1 1-1h7.9l8.1 8.1a1.5 1.5 0 0 1 0 2.1l-6.8 6.8a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8.3" cy="8.3" r="1.5"/>',
  pago: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3.5"/>',
  correo: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6.5L20.5 7"/>',
  formulario: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M8.5 10h7M8.5 13.5h7M8.5 17h4"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.6 12.4a9.5 9.5 0 0 1 12.8 0M8.7 15.8a5 5 0 0 1 6.6 0"/><circle cx="12" cy="19.3" r=".8"/>',
  iglesia: '<path d="M12 2.5v5M10 4.5h4"/><path d="M5 21v-9.5l7-4 7 4V21"/><path d="M3 21h18"/><path d="M10 21v-3.5a2 2 0 0 1 4 0V21"/>',
  personas: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.6"/><path d="M16.2 14.2A4.6 4.6 0 0 1 21 19"/>',
  boda: '<circle cx="9" cy="14.5" r="5"/><circle cx="15" cy="14.5" r="5"/><path d="M12 3.2l1.8 1.8L12 6.8 10.2 5z"/>',
  salud: '<path d="M9.2 3.5h5.6v5.7h5.7v5.6h-5.7v5.7H9.2v-5.7H3.5V9.2h5.7z"/>',
  casa: '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>',
  documento: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 15.5h6"/>',
  tijeras: '<circle cx="6.5" cy="17.5" r="2.8"/><circle cx="17.5" cy="17.5" r="2.8"/><path d="M8.6 15.6L19 4M15.4 15.6L5 4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r=".6"/>',
  // Fidelización y otros negocios (22 nov 2026)
  regalo: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8.5h14V12M12 8v12.5"/><path d="M12 8C10.5 4 6.5 4 6.5 6.3 6.5 8 9.5 8 12 8zM12 8c1.5-4 5.5-4 5.5-1.7C17.5 8 14.5 8 12 8z"/>',
  cumpleanos: '<path d="M4 21h16M5 21v-7.5A1.5 1.5 0 0 1 6.5 12h11a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M5 16.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0 2.3 1 3.5 0 2.3-1 3.5 0"/><path d="M12 12V8.5"/><path d="M12 3.5c1.2 1.4 1.2 2.6 0 3.3-1.2-.7-1.2-1.9 0-3.3z"/>',
  premio: '<path d="M8 3.5h8v6a4 4 0 0 1-8 0z"/><path d="M8 5.5H4.5V7A3.5 3.5 0 0 0 8 10.5M16 5.5h3.5V7a3.5 3.5 0 0 1-3.5 3.5"/><path d="M12 13.5v3.5M8 20.5h8M9.5 20.5V18h5v2.5"/>',
  vip: '<path d="M3.5 8l4 4L12 5.5l4.5 6.5 4-4-1.8 10.5H5.3z"/><path d="M5.5 21h13"/>',
  sellos: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="7.5" cy="10.5" r="1.6"/><circle cx="12" cy="10.5" r="1.6"/><circle cx="16.5" cy="10.5" r="1.6"/><path d="M6 15.5h12"/>',
  descuento: '<circle cx="12" cy="12" r="9"/><path d="M8.5 15.5l7-7"/><circle cx="9" cy="9" r="1.2"/><circle cx="15" cy="15" r="1.2"/>',
  cafe: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5h-2"/><path d="M3 21.5h14"/><path d="M8 3.5c-.8 1 .8 2 0 3M12 3.5c-.8 1 .8 2 0 3"/>',
  corazon: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  compartir: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
  mascotas: '<path d="M8 16.5c0-2.5 1.8-4.5 4-4.5s4 2 4 4.5c0 1.8-1.5 3-4 3s-4-1.2-4-3z"/><circle cx="6" cy="10.5" r="1.8"/><circle cx="9.5" cy="6.5" r="1.8"/><circle cx="14.5" cy="6.5" r="1.8"/><circle cx="18" cy="10.5" r="1.8"/>',
};

// Ícono de cada botón: 1) el que se escribe en botonN_icono, 2) el de la red o el mapa según el enlace,
// 3) según el texto del botón ("Pedidos" → bolsa, "Sedes" → tienda), 4) según el servicio (Rappi, Doctoralia…), 5) globo.
const ICONOS_EXTRA = ['instagram', 'facebook', 'tiktok', 'youtube', 'x', 'telegram', 'maps', 'waze', 'menu', 'catalogo', 'domicilio', 'tienda', 'reservas', 'llamar', 'correo', 'horario', 'promos', 'pago', 'formulario', 'web', 'enlace', 'iglesia', 'personas', 'boda', 'salud', 'casa', 'documento', 'tijeras', 'info', 'regalo', 'cumpleanos', 'premio', 'vip', 'sellos', 'descuento', 'cafe', 'corazon', 'compartir', 'mascotas'];
const ALIAS_ICONO = {
  twitter: 'x', mapa: 'maps', ubicacion: 'maps', google_maps: 'maps', pagina: 'web', sitio: 'web', link: 'enlace',
  carta: 'menu', productos: 'catalogo', pedidos: 'domicilio', domicilios: 'domicilio', rappi: 'domicilio', sedes: 'tienda', local: 'tienda',
  citas: 'reservas', cita: 'reservas', agenda: 'reservas', reserva: 'reservas', telefono: 'llamar', email: 'correo', mail: 'correo', promociones: 'promos', pagos: 'pago', solicitud: 'formulario', pedido: 'formulario',
  // Palabras comunes en español (sin tildes; el plural se entiende solo)
  direccion: 'maps', localizacion: 'maps', llegar: 'maps', como_llegar: 'maps', mapas: 'maps',
  comida: 'menu', restaurante: 'menu', platos: 'menu', bebidas: 'menu',
  catalogo_de_productos: 'catalogo', servicio: 'catalogo', portafolio: 'catalogo', galeria: 'catalogo',
  delivery: 'domicilio', bolsa: 'domicilio', compras: 'domicilio', comprar: 'domicilio', carrito: 'domicilio',
  sede: 'tienda', sucursal: 'tienda', negocio: 'tienda', almacen: 'tienda',
  calendario: 'reservas', turno: 'reservas', agendar: 'reservas', consulta: 'reservas',
  llamada: 'llamar', celular: 'llamar', contacto: 'llamar', contactanos: 'llamar',
  correo_electronico: 'correo', mensaje: 'correo',
  hora: 'horario', reloj: 'horario', abierto: 'horario',
  promo: 'promos', oferta: 'promos', etiqueta: 'promos',
  nequi: 'pago', daviplata: 'pago', tarjeta: 'pago', pagar: 'pago', dinero: 'pago',
  formulario_de_contacto: 'formulario', inscripcion: 'formulario', registro: 'formulario', encuesta: 'formulario',
  internet: 'web', sitio_web: 'web', globo: 'web', mundo: 'web',
  vinculo: 'enlace', mas: 'enlace',
  parroquia: 'iglesia', templo: 'iglesia', capilla: 'iglesia', misa: 'iglesia', eucaristia: 'iglesia', cruz: 'iglesia', religion: 'iglesia',
  persona: 'personas', gente: 'personas', grupo: 'personas', comunidad: 'personas', equipo: 'personas', nosotros: 'personas', usuarios: 'personas', pastoral: 'personas',
  matrimonio: 'boda', anillo: 'boda', anillos: 'boda', novios: 'boda', bautismo: 'boda',
  medico: 'salud', doctor: 'salud', consultorio: 'salud', clinica: 'salud', hospital: 'salud', odontologia: 'salud', especialidad: 'salud', cruz_medica: 'salud',
  hogar: 'casa', inicio: 'casa', conjunto: 'casa', apartamento: 'casa', edificio: 'casa', administracion: 'casa', residentes: 'casa', inmobiliaria: 'casa',
  requisito: 'documento', documentos: 'documento', tramite: 'documento', certificado: 'documento', archivo: 'documento', pdf: 'documento', papeles: 'documento', reglamento: 'documento',
  tijera: 'tijeras', barberia: 'tijeras', peluqueria: 'tijeras', corte: 'tijeras', salon: 'tijeras', belleza: 'tijeras',
  informacion: 'info', ayuda: 'info', preguntas: 'info', dudas: 'info', faq: 'info',
  obsequio: 'regalo', regalar: 'regalo', regala: 'regalo', bono: 'regalo', gift: 'regalo', tarjeta_de_regalo: 'regalo', sorpresa: 'regalo',
  cumple: 'cumpleanos', pastel: 'cumpleanos', torta: 'cumpleanos', ponque: 'cumpleanos', celebracion: 'cumpleanos', fiesta: 'cumpleanos',
  premios: 'premio', mis_premios: 'premio', recompensa: 'premio', trofeo: 'premio', copa: 'premio', ganar: 'premio', logro: 'premio',
  corona: 'vip', club: 'vip', exclusivo: 'vip', socio: 'vip', membresia: 'vip', miembro: 'vip',
  sello: 'sellos', fidelidad: 'sellos', fidelizacion: 'sellos', puntos: 'sellos', cliente_frecuente: 'sellos', frecuente: 'sellos', acumula: 'sellos', visitas: 'sellos', tarjeta_de_sellos: 'sellos',
  descuentos: 'descuento', porcentaje: 'descuento', rebaja: 'descuento', cupon: 'descuento',
  cafeteria: 'cafe', tinto: 'cafe', taza: 'cafe', panaderia: 'cafe', desayuno: 'cafe', postres: 'cafe',
  donar: 'corazon', donacion: 'corazon', donaciones: 'corazon', ofrenda: 'corazon', diezmo: 'corazon', favorito: 'corazon', amor: 'corazon', apoyo: 'corazon',
  recomendar: 'compartir', recomiendanos: 'compartir', referidos: 'compartir', invitar: 'compartir', invita: 'compartir',
  mascota: 'mascotas', perro: 'mascotas', gato: 'mascotas', veterinaria: 'mascotas', huella: 'mascotas', pet: 'mascotas',
};
// Busca el ícono de una palabra de la hoja: exacta, por alias o sin plural ("Horarios" → horario)
function claveIcono(palabra) {
  const n = normalizar(palabra ?? '').replace(/^_+|_+$/g, '');
  if (!n) return '';
  for (const k of [n, n.replace(/es$/, ''), n.replace(/s$/, '')]) {
    const clave = ALIAS_ICONO[k] ?? k;
    if (ICONOS_EXTRA.includes(clave)) return clave;
  }
  return null;
}
const TEXTO_ICONO = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  x: 'X',
  telegram: 'Telegram',
  maps: 'Cómo llegar',
  waze: 'Waze',
  menu: 'Ver menú',
  catalogo: 'Ver catálogo',
  domicilio: 'Pide a domicilio',
  tienda: 'Nuestras sedes',
  reservas: 'Agenda tu cita',
  llamar: 'Llámanos',
  correo: 'Enviar correo',
  horario: 'Horario',
  promos: 'Promociones',
  pago: 'Medios de pago',
  formulario: 'Haz tu solicitud',
  web: 'Nuestra web',
  enlace: 'Más info',
  iglesia: 'Nuestra parroquia',
  personas: 'Nosotros',
  boda: 'Matrimonios',
  salud: 'Servicios',
  casa: 'Administración',
  documento: 'Requisitos',
  tijeras: 'Servicios',
  info: 'Más información',
  regalo: 'Regala una tarjeta',
  cumpleanos: 'Tu cumpleaños',
  premio: 'Mis premios',
  vip: 'Club VIP',
  sellos: 'Acumula y gana',
  descuento: 'Descuentos',
  cafe: 'Nuestra carta',
  corazon: 'Apóyanos',
  compartir: 'Recomiéndanos',
  mascotas: 'Mascotas',
};
// Palabras del texto del botón (ya normalizado: sin tildes y en minúsculas)
const ICONO_POR_TEXTO = [
  // Primero los de fidelización: "Regala una cita" es un regalo, no una reserva
  ['cumpleanos', /cumple/],
  ['regalo', /regal|obsequio/],
  ['premio', /premio|recompensa/],
  ['sellos', /cliente_frecuente|fidelidad|sellos|acumula/],
  ['vip', /(^|_)(vip|club)(_|$)/],
  ['descuento', /descuento|rebaja|cupon/],
  ['compartir', /recomienda|comparte|referid|invita/],
  ['corazon', /donar|donacion|ofrenda|diezmo/],
  ['domicilio', /domicilio|pedido|pide|delivery|rappi|didi|ifood/],
  ['menu', /(^|_)(menu|carta)(_|$)/],
  ['tienda', /sede|tienda|local|sucursal|punto_de_venta/],
  ['reservas', /reserva|cita|agend|turno|consulta/],
  ['maps', /llegar|ubicacion|direccion|mapa/],
  ['llamar', /llama|telefono/],
  ['correo', /correo|e_?mail/],
  ['horario', /horario/],
  ['promos', /promo|oferta/],
  ['pago', /pago|paga|nequi|daviplata/],
  ['catalogo', /catalogo|producto|servicio/],
  ['iglesia', /misa|eucarist|parroquia|capilla|templo|iglesia/],
  ['boda', /boda|matrimonio|bautizo|bautismo/],
  ['personas', /grupo|comunidad|equipo|nosotros|pastoral/],
  ['documento', /requisito|documento|tramite|certificado|reglamento/],
  ['salud', /salud|medic|doctor|odontolog|especialidad/],
  ['tijeras', /corte|barber|peluquer/],
  ['casa', /conjunto|administracion|residente|apartamento/],
  ['cafe', /(^|_)(cafe|cafeteria|tinto|panaderia)(_|$)/],
  ['mascotas', /mascota|veterinari|perro|gato/],
];
// Servicios conocidos por su dominio
const ICONO_POR_DOMINIO = [
  ['domicilio', /(^|\.)(rappi\.(com|co|com\.co)|didi-food\.(com|co|com\.co)|didifood\.(com|co|com\.co)|ifood\.(com|co|com\.co))$/],
  ['reservas', /(^|\.)(calendly\.com|doctoralia\.(co|com|com\.co)|booksy\.(com|co|com\.co)|agendapro\.(com|co|com\.co)|fresha\.(com|co|com\.co)|setmore\.com|simplybook\.me|cal\.com)$/],
];
const TEXTO_DOMINIO = { 'rappi.com.co': 'Pide en Rappi', 'rappi.com': 'Pide en Rappi', 'rappi.co': 'Pide en Rappi' };

function elegirIcono({ forzado, texto, url, defecto, etiqueta, columna }) {
  if (forzado) {
    const clave = claveIcono(forzado);
    if (clave) return clave;
    avisar(`${etiqueta}: el ícono "${forzado}" de ${columna} no existe. Elige uno de la lista de la hoja: ${ICONOS_EXTRA.join(', ')}. Se elige automático.`);
  }
  if (url.startsWith('tel:')) return 'llamar'; // aunque el texto diga otra cosa ("Consulta"): lo que hace es llamar
  if (url.startsWith('mailto:')) return 'correo';
  const porEnlace = iconoExtra(url);
  if (porEnlace !== 'web') return porEnlace;
  const t = normalizar(texto ?? '');
  for (const [clave, patron] of ICONO_POR_TEXTO) if (t && patron.test(t)) return clave;
  const host = new URL(url).hostname.replace(/^www\./, '');
  for (const [clave, patron] of ICONO_POR_DOMINIO) if (patron.test(host)) return clave;
  return defecto;
}

function iconoExtra(url) {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, '');
  if (/(^|\.)instagram\.com$/.test(host)) return 'instagram';
  if (/(^|\.)(facebook\.com|fb\.com|fb\.me)$/.test(host)) return 'facebook';
  if (/(^|\.)tiktok\.com$/.test(host)) return 'tiktok';
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return 'youtube';
  if (/^(x\.com|twitter\.com)$/.test(host)) return 'x';
  if (/^(t\.me|telegram\.me)$/.test(host)) return 'telegram';
  if (/(^|\.)waze\.com$/.test(host)) return 'waze';
  if (host === 'maps.app.goo.gl' || host === 'maps.google.com') return 'maps';
  if ((host === 'goo.gl' || /(^|\.)google\.[a-z.]+$/.test(host)) && u.pathname.startsWith('/maps')) return 'maps';
  return 'web';
}

// Redes sociales: una columna por red. Acepta el enlace completo o solo el usuario (@usuario).
const REDES = [
  { clave: 'instagram', nombre: 'Instagram', perfil: (u) => `https://instagram.com/${u}` },
  { clave: 'facebook', nombre: 'Facebook', perfil: (u) => `https://facebook.com/${u}` },
  { clave: 'tiktok', nombre: 'TikTok', perfil: (u) => `https://www.tiktok.com/@${u}` },
  { clave: 'youtube', nombre: 'YouTube', perfil: (u) => `https://www.youtube.com/@${u}` },
  { clave: 'x', nombre: 'X', perfil: (u) => `https://x.com/${u}` },
  { clave: 'telegram', nombre: 'Telegram', perfil: (u) => `https://t.me/${u}` },
];

// Devuelve el enlace del perfil, '' si está vacío, o null si no es válido o no es de esa red
function enlaceRed(red, valor) {
  const v = (valor ?? '').trim();
  if (!v) return '';
  if (/^@?[\w.-]{1,60}$/.test(v) && !/^(www\.)?[a-z]+\.(com|me|be)$/i.test(v)) return red.perfil(v.replace(/^@/, '')); // solo el usuario
  const url = urlSegura(v);
  return url && iconoExtra(url) === red.clave ? url : null;
}

function svgIcono(clave) {
  if (MARCAS[clave]) {
    return `<svg class="relleno" viewBox="0 0 24 24" aria-hidden="true"><path d="${MARCAS[clave]}"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONOS[clave] ?? ICONOS.enlace}</svg>`;
}

// ---------- Logos ----------
// Huella corta del contenido: si cambias el logo, cambia el nombre y nadie ve el viejo guardado en su celular
const huella = (contenido) => createHash('md5').update(contenido).digest('hex').slice(0, 8);

function dimensionesSvg(txt) {
  const vb = txt.match(/viewBox\s*=\s*["']\s*[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)/i);
  if (vb) return { w: +vb[1], h: +vb[2] };
  const w = txt.match(/<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i);
  const h = txt.match(/<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i);
  return w && h ? { w: +w[1], h: +h[1] } : null;
}

// Calcula el tamaño final en pantalla: lo más grande posible dentro de la caja, sin deformar
function ajustarACaja(w, h, esVector) {
  const tope = esVector ? 4 : 2; // un logo pequeño se agranda como mucho al doble
  const k = Math.min(CAJA_LOGO.w / w, CAJA_LOGO.h / h, tope);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

// ¿El logo es claro y transparente (por ejemplo, blanco)? Entonces se perdería sobre una tarjeta blanca.
async function esLogoClaro(buffer) {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .resize(48, 48, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let suma = 0;
  let opacos = 0;
  let transparentes = 0;
  const total = info.width * info.height;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 250) transparentes++;
    if (a > 128) {
      suma += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      opacos++;
    }
  }
  return opacos > 0 && suma / opacos > 0.8 && transparentes / total > 0.1;
}

// Qué parte del logo es transparente (0 a 1)
async function fraccionTransparente(buffer) {
  const { data } = await sharp(buffer).ensureAlpha().resize(64, 64, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  let t = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) t++;
  return t / (data.length / 4);
}

// Si el logo trae su propio fondo liso (como un JPG con fondo crema), devuelve ese color para usarlo en la placa.
// Se mira el borde de la imagen ya recortada: si la mayoría de sus píxeles son de un mismo color, ese es el fondo.
// Si el borde tiene degradado o foto, devuelve null y el logo se muestra tal cual.
async function colorFondoLiso(buffer) {
  const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const borde = [];
  const tomar = (x, y) => {
    const i = (y * w + x) * 3;
    borde.push([data[i], data[i + 1], data[i + 2]]);
  };
  for (let x = 0; x < w; x++) { tomar(x, 0); tomar(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { tomar(0, y); tomar(w - 1, y); }
  // color más repetido (agrupando tonos parecidos)
  const grupos = new Map();
  for (const p of borde) {
    const k = p.map((c) => c >> 4).join(',');
    const g = grupos.get(k) ?? { n: 0, suma: [0, 0, 0] };
    g.n++;
    p.forEach((c, i) => (g.suma[i] += c));
    grupos.set(k, g);
  }
  const mejor = [...grupos.values()].sort((a, b) => b.n - a.n)[0];
  const medio = mejor.suma.map((c) => c / mejor.n);
  const cercanos = borde.filter((p) => p.every((c, i) => Math.abs(c - medio[i]) <= 24)).length;
  return cercanos / borde.length >= 0.7 ? rgbAHex(medio) : null;
}

// Color con carácter más repetido del logo (sin contar su fondo, blancos ni grises). Sirve de color secundario.
async function colorDelLogo(buffer, fondo) {
  const { data } = await sharp(buffer).ensureAlpha().resize(64, 64, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const grupos = new Map();
  let opacos = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const p = [data[i], data[i + 1], data[i + 2]];
    opacos++;
    if (Math.max(...p) - Math.min(...p) < 40) continue; // gris, blanco o negro
    if (fondo && distanciaColor(rgbAHex(p), fondo) < 48) continue;
    const k = p.map((c) => c >> 5).join(',');
    const g = grupos.get(k) ?? { n: 0, suma: [0, 0, 0] };
    g.n++;
    p.forEach((c, j) => (g.suma[j] += c));
    grupos.set(k, g);
  }
  const mejor = [...grupos.values()].sort((a, b) => b.n - a.n)[0];
  return mejor && mejor.n >= opacos * 0.03 ? rgbAHex(mejor.suma.map((c) => c / mejor.n)) : null;
}

// Busca el archivo del logo sin importar mayúsculas ni si falta la extensión.
// En Windows "logo005.png" y "logo005.PNG" son el mismo archivo, pero en GitHub (Linux) no: sin esto, funciona en el
// computador y falla al publicar.
function buscarLogo(nombre, carpeta = '') {
  let lista;
  try {
    lista = readdirSync(`${LOGOS_DIR}/${carpeta}`, { withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith('.')).map((f) => f.name);
  } catch {
    return null;
  }
  const n = nombre.toLowerCase();
  const archivo = lista.find((f) => f === nombre) ?? lista.find((f) => f.toLowerCase() === n) ?? lista.find((f) => f.toLowerCase().replace(/\.[^.]+$/, '') === n);
  return archivo ? (carpeta ? `${carpeta}/${archivo}` : archivo) : null;
}

// Fotos subidas con el botón "Subir foto" del formulario (B44): la columna trae el enlace de Google Drive.
// Cada subida crea un archivo nuevo en Drive, así que una foto ya descargada no cambia: se guarda en FOTOS_DRIVE
// (en GitHub, en la caché del robot) y sirve de respaldo si Drive falla.
const FOTOS_DRIVE = '.fotos-drive';
const DRIVE_BASE = process.env.DRIVE_BASE ?? 'https://drive.google.com'; // solo se cambia para pruebas
const FOTO_MAX_BYTES = 10 * 1024 * 1024;
const fotosUsadas = new Set();
const idDrive = (valor) => valor.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|(?:open|uc)\?(?:[\w=&]*&)?id=)([\w-]{20,100})(?:[/?&#]|$)/)?.[1] ?? null;

// El tipo sale del contenido, no del nombre. Solo fotos: nunca SVG ni una página web de Drive
function tipoDeFoto(b) {
  if (b.length > 12 && b.readUInt32BE(0) === 0x89504e47) return '.png';
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  return null;
}

async function fotoDeDrive(clave, etiqueta, tipo) {
  const guardada = ['.png', '.jpg', '.webp'].map((ext) => clave + ext).find((f) => existsSync(`${FOTOS_DRIVE}/${f}`));
  if (guardada) {
    fotosUsadas.add(guardada);
    return `${FOTOS_DRIVE}/${guardada}`;
  }
  let motivo;
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const res = await fetch(`${DRIVE_BASE}/uc?export=download&id=${clave}`, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('Drive respondió ' + res.status);
      if (Number(res.headers.get('content-length')) > FOTO_MAX_BYTES) throw new Error('pesa más de 10 MB');
      const datos = Buffer.from(await res.arrayBuffer());
      if (datos.length > FOTO_MAX_BYTES) throw new Error('pesa más de 10 MB');
      const ext = tipoDeFoto(datos);
      if (!ext) throw new Error('no es una foto JPG, PNG o WEBP, o no está compartida por enlace');
      await mkdir(FOTOS_DRIVE, { recursive: true });
      await writeFile(`${FOTOS_DRIVE}/${clave}${ext}`, datos);
      fotosUsadas.add(clave + ext);
      return `${FOTOS_DRIVE}/${clave}${ext}`;
    } catch (e) {
      motivo = e.message;
      if (intento < 3) await new Promise((r) => setTimeout(r, intento * 1500));
    }
  }
  avisar(`${etiqueta}: no pude descargar de Google Drive la foto de ${tipo} (${motivo}). Súbela de nuevo desde el formulario.`);
  return null;
}

// Borra las copias de fotos que ya no usa ninguna tarjeta
async function limpiarFotosDrive() {
  if (!existsSync(FOTOS_DRIVE)) return;
  for (const f of readdirSync(FOTOS_DRIVE)) if (!fotosUsadas.has(f)) await rm(`${FOTOS_DRIVE}/${f}`, { force: true });
}

// Foto de un negocio (tipo: 'logo' o 'portada'): devuelve la ruta del archivo o null. Orden:
// 1) la que se subió con el formulario (enlace de Drive en la columna);
// 2) la carpeta del negocio, logos/<id>/logo.* o logos/<id>/portada.*;
// 3) lo que diga la columna: un archivo de logos/ o "carpeta/archivo" (ej. "demo-malva/logo").
async function buscarFoto(id, tipo, valor, etiqueta) {
  const drive = idDrive(valor);
  const subida = drive ? await fotoDeDrive(drive, etiqueta, tipo) : null;
  if (subida) return subida;
  const [, carpeta = '', archivo] = valor.match(/^(?:([a-z0-9][a-z0-9-]*)\/)?([\w. -]+)$/i) ?? [];
  const f = buscarLogo(tipo, id) ?? (archivo ? buscarLogo(archivo, carpeta.toLowerCase()) : null);
  return f ? `${LOGOS_DIR}/${f}` : null;
}

// Foto de portada (opcional): se recorta a 900×500 y se comprime para que la página siga siendo liviana
const PORTADA = { w: 900, h: 500, maxBytes: 70 * 1024 };
async function prepararPortada(id, valor, etiqueta) {
  const v = (valor ?? '').trim();
  const archivo = await buscarFoto(id, 'portada', v, etiqueta);
  if (!archivo && (!v || idDrive(v))) return null; // si falló Drive, ya se avisó
  if (!archivo || !['.jpg', '.jpeg', '.png', '.webp'].includes(extname(archivo).toLowerCase())) {
    avisar(`${etiqueta}: no encontré la foto de portada (JPG, PNG o WEBP). Ponla en logos/${id}/ con el nombre portada. Se omite.`);
    return null;
  }
  if (!sharp) {
    avisar(`${etiqueta}: la portada necesita "sharp" para reducir su peso. Se omite.`);
    return null;
  }
  try {
    const base = sharp(await readFile(archivo)).rotate().resize(PORTADA.w, PORTADA.h, { fit: 'cover', position: 'attention' });
    let datos;
    for (const calidad of [72, 62, 52]) {
      datos = await base.clone().jpeg({ quality: calidad, mozjpeg: true }).toBuffer();
      if (datos.length <= PORTADA.maxBytes) break;
    }
    await mkdir(`${SALIDA}/logos`, { recursive: true });
    const nombre = `${id}-portada-${huella(datos)}.jpg`;
    await writeFile(`${SALIDA}/logos/${nombre}`, datos);
    return { src: `../logos/${nombre}`, kb: Math.round(datos.length / 1024) };
  } catch (e) {
    avisar(`${etiqueta}: no se pudo procesar la portada "${archivo}" (${e.message}). Se omite.`);
    return null;
  }
}

// Devuelve { src, w, h, claro } o null (sin logo) o 'error'
// Cuánto puede crecer un logo dentro del medallón redondo sin que el círculo le corte nada.
// Mide qué tan lejos del centro llega el dibujo (sin contar el fondo) y devuelve la fracción del medallón
// que puede ocupar el lado mayor de la imagen: un logo redondo llega a 0.96, uno cuadrado a unos 0.68.
const ESCALA_LOGO_DEFECTO = 0.72;
// fondo: color que no cuenta como dibujo (el fondo liso del logo o, sobre placa blanca, el blanco)
async function escalaLogo(buffer, fondo) {
  try {
    const { data, info } = await sharp(buffer, { density: 144 }).resize({ width: 160, height: 160, fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = info;
    const f = fondo ? [1, 3, 5].map((i) => parseInt(fondo.slice(i, i + 2), 16)) : null;
    const radio = Math.max(w, h) / 2;
    const distancias = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        if (data[p + 3] < 48) continue; // transparente
        if (f && Math.abs(data[p] - f[0]) + Math.abs(data[p + 1] - f[1]) + Math.abs(data[p + 2] - f[2]) < 60) continue; // fondo liso
        distancias.push(Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2) / radio);
      }
    }
    if (distancias.length < 20) return ESCALA_LOGO_DEFECTO;
    distancias.sort((a, b) => a - b);
    const alcance = distancias[Math.floor(distancias.length * 0.998)]; // ignora puntos sueltos de ruido
    return Math.round(Math.min(0.96, Math.max(0.62, 0.96 / alcance)) * 100) / 100;
  } catch {
    return ESCALA_LOGO_DEFECTO;
  }
}

async function prepararLogo(id, valor, etiqueta) {
  const v = (valor ?? '').trim();
  const archivo = await buscarFoto(id, 'logo', v, etiqueta);
  if (!v && !archivo) return null;
  if (!archivo && idDrive(v)) return 'error'; // si falló Drive, ya se avisó

  if (!archivo && /^https?:\/\//i.test(v)) {
    const u = urlSegura(v);
    if (!u) {
      avisar(`${etiqueta}: el enlace del logo no es válido. Se usará la inicial del negocio.`);
      return 'error';
    }
    return { src: u, w: 0, h: 0, claro: false, opaco: false, fondoEsquina: null };
  }

  if (!archivo) {
    avisar(`${etiqueta}: no encontré el logo "${v}". Ponlo en logos/${id}/ con el nombre logo (PNG, JPG, WEBP o SVG). Se usará la inicial del negocio.`);
    return 'error';
  }

  const ruta = archivo;
  const ext = extname(archivo).toLowerCase();
  await mkdir(`${SALIDA}/logos`, { recursive: true });

  // Logo vectorial: se publica tal cual (nítido a cualquier tamaño)
  if (ext === '.svg') {
    const txt = await readFile(ruta, 'utf8');
    const dim = dimensionesSvg(txt);
    if (!dim) avisar(`${etiqueta}: el SVG del logo no indica su tamaño (viewBox); puede verse mal ajustado.`);
    const nombreSvg = `${id}-${huella(txt)}.svg`;
    await copyFile(ruta, `${SALIDA}/logos/${nombreSvg}`);
    const caja = ajustarACaja(dim?.w || 200, dim?.h || 100, true);
    const secundario = sharp ? await colorDelLogo(Buffer.from(txt), null).catch(() => null) : null;
    const escala = sharp ? await escalaLogo(Buffer.from(txt), null) : ESCALA_LOGO_DEFECTO;
    const escalaSobreBlanco = sharp ? await escalaLogo(Buffer.from(txt), '#ffffff') : escala;
    return { src: `../logos/${nombreSvg}`, w: caja.w, h: caja.h, claro: false, opaco: false, fondoEsquina: null, secundario, escala, escalaSobreBlanco };
  }

  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    avisar(`${etiqueta}: el logo "${archivo}" debe ser PNG, JPG, WEBP o SVG. Se usará la inicial del negocio.`);
    return 'error';
  }

  // Sin sharp: se publica tal cual
  if (!sharp) {
    const nombreCopia = `${id}-${huella(await readFile(ruta))}${ext}`;
    await copyFile(ruta, `${SALIDA}/logos/${nombreCopia}`);
    return { src: `../logos/${nombreCopia}`, w: 0, h: 0, claro: false, opaco: false, fondoEsquina: null };
  }

  try {
    const original = await readFile(ruta);
    const base = sharp(original).rotate(); // respeta la orientación de la foto
    const meta = await sharp(await base.clone().toBuffer()).metadata();

    // 1) Quitar márgenes vacíos (blancos o transparentes) alrededor del logo
    let recortado;
    try {
      recortado = await sharp(await base.clone().toBuffer()).trim({ threshold: 14 }).toBuffer();
    } catch {
      recortado = await base.clone().toBuffer(); // imagen de un solo color o sin márgenes
    }

    // 2) Ajustar a un tamaño estándar, sin agrandar
    // PNG si el logo tiene transparencia, JPG si no: formatos que abren en cualquier celular (WebP falla en algunos viejos)
    // Un PNG puede traer canal de transparencia sin tener nada transparente: en ese caso se trata como logo con fondo propio
    let conTransparencia = (await sharp(recortado).metadata()).hasAlpha === true;
    if (conTransparencia && (await fraccionTransparente(recortado)) < 0.01) conTransparencia = false;
    // Fondo propio del logo: si el borde es de un solo color, la placa usará ese color
    const fondoEsquina = conTransparencia ? null : await colorFondoLiso(await sharp(recortado).flatten({ background: '#ffffff' }).toBuffer());
    const ajustado = sharp(recortado).resize({ width: LOGO_MAX_PX, height: LOGO_MAX_PX, fit: 'inside', withoutEnlargement: true });
    const final = conTransparencia
      ? await ajustado.png({ palette: true, quality: 92, compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
      : await ajustado.flatten({ background: '#ffffff' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });

    const { width: w, height: h } = final.info;
    const nombreFinal = `${id}-${huella(final.data)}.${conTransparencia ? 'png' : 'jpg'}`;
    await writeFile(`${SALIDA}/logos/${nombreFinal}`, final.data);

    // 3) Avisos de calidad
    const mayor = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (Math.max(w, h) < LOGO_MIN_PX) {
      avisar(`${etiqueta}: el logo mide solo ${w}×${h} px después de recortar; se verá borroso. Pide uno de al menos ${LOGO_MIN_PX} px de ancho (mejor PNG transparente o SVG).`);
    }
    const proporcion = Math.max(w / h, h / w);
    if (proporcion > 5) {
      avisar(`${etiqueta}: el logo es muy ${w > h ? 'alargado' : 'alto'} (${w}×${h}); se verá pequeño. Si tiene una versión más compacta, úsala.`);
    }
    const recorte = meta.width && meta.height ? 1 - (w * h) / (meta.width * meta.height) : 0;
    if (recorte > 0.05) {
      console.log(`  · ${id}: logo recortado (${meta.width}×${meta.height} → ${w}×${h}), sin márgenes vacíos.`);
    }

    const caja = ajustarACaja(w, h, false);
    const secundario = await colorDelLogo(final.data, fondoEsquina);
    // Con transparencia, cuenta lo que no es transparente; con fondo liso, lo que no es de ese color
    const escala = conTransparencia || fondoEsquina ? await escalaLogo(final.data, conTransparencia ? null : fondoEsquina) : ESCALA_LOGO_DEFECTO;
    // Un PNG transparente puede traer un disco blanco alrededor: sobre la placa blanca no se ve, así que no cuenta
    const escalaSobreBlanco = conTransparencia ? await escalaLogo(final.data, '#ffffff') : escala;
    return { src: `../logos/${nombreFinal}`, w: caja.w, h: caja.h, claro: await esLogoClaro(final.data), mayor, opaco: !conTransparencia, fondoEsquina, secundario, escala, escalaSobreBlanco };
  } catch (e) {
    avisar(`${etiqueta}: no se pudo procesar el logo "${archivo}" (${e.message}). Se usará la inicial del negocio.`);
    return 'error';
  }
}

// ---------- Lectura de la hoja ----------
const PESTANAS = { negocios: 'Negocios', pruebas: 'Negocios prueba' };
const SHEETS_BASE = process.env.SHEETS_BASE ?? 'https://docs.google.com'; // solo se cambia para pruebas

async function descargarCSV(base) {
  const url = base + (base.includes('?') ? '&' : '?') + 'nocache=' + Date.now();
  const res = await fetch(url, { redirect: 'follow' });
  const texto = await res.text();
  if (!res.ok) throw new Error('Google respondió ' + res.status + '.');
  if (/^\s*</.test(texto)) throw new Error('Google devolvió una página web en vez de datos.');
  return texto;
}

// Devuelve { texto, xlsx }: el CSV y de dónde sacar la versión .xlsx (para los vínculos con nombre)
async function leerCSV() {
  if (process.env.SHEET_CSV_FILE) {
    const archivo = process.env.SHEET_XLSX_FILE; // solo para pruebas locales
    return { texto: await readFile(process.env.SHEET_CSV_FILE, 'utf8'), xlsx: archivo ? { archivo } : null };
  }
  const id = (process.env.SHEET_ID ?? '').trim();
  const gid = (process.env.SHEET_GID ?? '').trim() || '0';
  const publicada = (process.env.SHEET_CSV_URL ?? '').trim();
  if (!id && !publicada) {
    fallar(
      'Falta la dirección de la hoja. Crea la variable SHEET_ID (o SHEET_CSV_URL) en GitHub: Settings → Secrets and variables → Actions → Variables.'
    );
  }

  const fuentes = [];
  if (id) {
    fuentes.push({
      nombre: 'lectura directa de la hoja',
      url: `${SHEETS_BASE}/spreadsheets/d/${encodeURIComponent(id)}/export?format=csv&gid=${encodeURIComponent(gid)}`,
      xlsx: { url: `${SHEETS_BASE}/spreadsheets/d/${encodeURIComponent(id)}/export?format=xlsx` },
      ayuda: 'Revisa que la hoja esté compartida como "Cualquier persona con el enlace" (Lector) y que SHEET_GID sea el de la pestaña Negocios.',
    });
  }
  if (publicada) {
    fuentes.push({
      nombre: 'enlace publicado en la web',
      url: publicada,
      xlsx: /output=csv/i.test(publicada) ? { url: publicada.replace(/output=csv/i, 'output=xlsx') } : null,
      ayuda: 'Revisa que la hoja esté "Publicada en la web" en formato CSV.',
    });
  }

  let ultimoError = '';
  for (const [i, fuente] of fuentes.entries()) {
    for (let intento = 1; intento <= 3; intento++) {
      try {
        const texto = await descargarCSV(fuente.url);
        console.log(`  Fuente de datos: ${fuente.nombre}.`);
        if (i > 0) avisar(`Se usó el ${fuente.nombre} porque la lectura directa falló. Los cambios pueden tardar unos minutos más en verse.`);
        return { texto, xlsx: fuente.xlsx };
      } catch (e) {
        ultimoError = `${fuente.nombre}: ${e.message} ${fuente.ayuda}`;
        console.warn(`  Intento ${intento} falló (${fuente.nombre}): ${e.message}`);
        await new Promise((r) => setTimeout(r, 1500 * intento));
      }
    }
  }
  fallar('No se pudo leer la hoja. ' + ultimoError);
}

// Pestaña "Negocios prueba" (B45): muestras y demos. Sin SHEET_GID_PRUEBAS no se lee. Si está configurada y falla, no se
// publica nada: el sitio anterior sigue en línea, en vez de perder las muestras.
async function leerPruebas() {
  if (process.env.SHEET_CSV_FILE) {
    const archivo = process.env.SHEET_CSV_FILE_PRUEBAS;
    return archivo ? { texto: await readFile(archivo, 'utf8'), xlsx: null } : null;
  }
  const id = (process.env.SHEET_ID ?? '').trim();
  const gid = (process.env.SHEET_GID_PRUEBAS ?? '').trim();
  if (!id || !gid) return null;
  const base = `${SHEETS_BASE}/spreadsheets/d/${encodeURIComponent(id)}/export?format=`;
  let error = '';
  for (let intento = 1; intento <= 3; intento++) {
    try {
      return { texto: await descargarCSV(`${base}csv&gid=${encodeURIComponent(gid)}`), xlsx: { url: `${base}xlsx` } };
    } catch (e) {
      error = e.message;
      console.warn(`  Intento ${intento} falló (pestaña ${PESTANAS.pruebas}): ${e.message}`);
      await new Promise((r) => setTimeout(r, 1500 * intento));
    }
  }
  fallar(`No se pudo leer la pestaña "${PESTANAS.pruebas}": ${error} Si la borraste, quita SHEET_GID_PRUEBAS del robot (publicar.yml).`);
}

// ---------- Vínculos con nombre ----------
// Si en la hoja se usa "Insertar vínculo" y se le pone un nombre (ej. "Sedes"), el CSV solo trae ese nombre.
// El enlace real sí viene en la versión .xlsx de la hoja: de ahí se toma, solo para las columnas de enlaces.
const COLUMNAS_ENLACE = new Set(['google_resenas', 'catalogo', ...BOTONES_EXTRA.map((n) => `boton${n}_url`), ...REDES.map((r) => r.clave)]);

// Lee los archivos de un .xlsx (que es un .zip) sin instalar nada más
function leerZip(buf) {
  let fin = buf.length - 22;
  while (fin >= 0 && buf.readUInt32LE(fin) !== 0x06054b50) fin--;
  if (fin < 0) throw new Error('el archivo .xlsx no es válido');
  const archivos = {};
  let p = buf.readUInt32LE(fin + 16);
  for (let i = buf.readUInt16LE(fin + 10); i > 0 && buf.readUInt32LE(p) === 0x02014b50; i--) {
    const metodo = buf.readUInt16LE(p + 10);
    const tamano = buf.readUInt32LE(p + 20);
    const largoNombre = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const nombre = buf.toString('utf8', p + 46, p + 46 + largoNombre);
    const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const datos = buf.subarray(inicio, inicio + tamano);
    archivos[nombre] = () => (metodo === 8 ? inflateRawSync(datos) : datos).toString('utf8');
    p += 46 + largoNombre + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return archivos;
}

const desescaparXml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const atributo = (texto, nombre) => texto.match(new RegExp(`(?:^|\\s)${nombre}="([^"]*)"`))?.[1];

// "J5" → [fila, columna] contando desde 0
function celda(ref) {
  const [, letras, num] = ref.match(/^([A-Z]+)(\d+)$/);
  let col = 0;
  for (const l of letras) col = col * 26 + l.charCodeAt(0) - 64;
  return [+num - 1, col - 1];
}

// Devuelve [[fila, columna, enlace], …] de la pestaña cuyos encabezados coinciden con los del CSV, o null
// Las dos pestañas tienen los mismos encabezados: primero se busca por su nombre
function vinculosXlsx(buf, encabezados, filaEncabezados, pestana) {
  const zip = leerZip(buf);
  let hojas = Object.keys(zip).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n));
  const libro = zip['xl/workbook.xml']?.() ?? '';
  const relLibro = zip['xl/_rels/workbook.xml.rels']?.() ?? '';
  const rid = [...libro.matchAll(/<sheet\b([^>]*)>/g)].find((m) => normalizar(desescaparXml(atributo(m[1], 'name') ?? '')) === normalizar(pestana))?.[1];
  const destino = rid && [...relLibro.matchAll(/<Relationship\b([^>]*)>/g)].find((m) => atributo(m[1], 'Id') === atributo(rid, 'r:id'))?.[1];
  if (destino) hojas = hojas.filter((n) => n.endsWith('/' + atributo(destino, 'Target').split('/').pop()));
  const compartidos = zip['xl/sharedStrings.xml']
    ? [...zip['xl/sharedStrings.xml']().matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
        desescaparXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''))
      )
    : [];
  for (const nombre of hojas) {
    const xml = zip[nombre]();
    const celdas = [...xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((m) => ({ attrs: m[1], dentro: m[2] ?? '' }));

    // ¿Es la pestaña de los negocios? Sus encabezados deben ser los mismos del CSV
    const titulos = [];
    for (const c of celdas) {
      const [f, col] = celda(atributo(c.attrs, 'r') ?? 'A0');
      if (f !== filaEncabezados) continue;
      const v = c.dentro.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? c.dentro.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? '';
      titulos[col] = normalizar(atributo(c.attrs, 't') === 's' ? compartidos[+v] ?? '' : desescaparXml(v));
    }
    if (!encabezados.every((h, j) => !h || titulos[j] === h)) continue;

    const vinculos = [];
    // 1) Vínculos insertados con "Insertar vínculo": <hyperlink ref="J5" r:id="rId1"/> + archivo de relaciones
    const rels = zip[nombre.replace('worksheets/', 'worksheets/_rels/') + '.rels'];
    const destinos = {};
    if (rels) for (const m of rels().matchAll(/<Relationship\b([^>]*)>/g)) destinos[atributo(m[1], 'Id')] = desescaparXml(atributo(m[1], 'Target') ?? '');
    for (const m of xml.matchAll(/<hyperlink\b([^>]*)>/g)) {
      const url = destinos[atributo(m[1], 'r:id')];
      const [desde, hasta = desde] = (atributo(m[1], 'ref') ?? '').split(':');
      if (!url || !desde) continue;
      const [f1, c1] = celda(desde);
      const [f2, c2] = celda(hasta);
      for (let f = f1; f <= f2; f++) for (let c = c1; c <= c2; c++) vinculos.push([f, c, url]);
    }
    // 2) Fórmulas =HYPERLINK("enlace"; "nombre")
    for (const c of celdas) {
      const formula = desescaparXml(c.dentro.match(/<f>([\s\S]*?)<\/f>/)?.[1] ?? '');
      const url = formula.match(/^HYPERLINK\(\s*"([^"]+)"/i)?.[1];
      const ref = atributo(c.attrs, 'r');
      if (url && ref) vinculos.push([...celda(ref), url]);
    }
    return vinculos;
  }
  return null;
}

async function aplicarVinculos(todas, iEncabezados, fuente, pestana) {
  try {
    let buf;
    if (fuente.archivo) buf = await readFile(fuente.archivo);
    else {
      const res = await fetch(fuente.url + (fuente.url.includes('?') ? '&' : '?') + 'nocache=' + Date.now(), { redirect: 'follow' });
      if (!res.ok) throw new Error('Google respondió ' + res.status);
      buf = Buffer.from(await res.arrayBuffer());
    }
    const encabezados = todas[iEncabezados].map(normalizar);
    const vinculos = vinculosXlsx(buf, encabezados, iEncabezados, pestana);
    if (!vinculos) throw new Error('no encontré la pestaña de los negocios en el .xlsx');
    let cambiados = 0;
    for (const [f, c, url] of vinculos) {
      if (f <= iEncabezados || !todas[f] || !COLUMNAS_ENLACE.has(encabezados[c])) continue;
      if ((todas[f][c] ?? '').trim() !== url) {
        todas[f][c] = url;
        cambiados++;
      }
    }
    if (cambiados) console.log(`  · ${cambiados} vínculo(s) con nombre: se usa el enlace real, no el texto que se ve en la celda.`);
  } catch (e) {
    avisar(`No se pudieron leer los vínculos con nombre (${e.message}). Si en una celda usaste "Insertar vínculo" con otro texto, ese botón puede fallar: pega el enlace completo.`);
  }
}

// ---------- Construcción de cada negocio ----------
const ORDEN_DEFECTO = ['resenas', 'pago', 'catalogo', 'whatsapp', ...BOTONES_EXTRA.map((n) => 'boton' + n), 'cumple'];
const NOMBRES_CLAVE = {
  resenas: 'resenas',
  resena: 'resenas',
  google: 'resenas',
  catalogo: 'catalogo',
  menu: 'catalogo',
  whatsapp: 'whatsapp',
  wa: 'whatsapp',
  cumple: 'cumple',
  cumpleanos: 'cumple',
  pago: 'pago',
  pagos: 'pago',
  pagar: 'pago',
  extra: 'boton4',
  extra1: 'boton4',
  extra2: 'boton5',
  ...Object.fromEntries(BOTONES_EXTRA.map((n) => ['boton' + n, 'boton' + n])),
};

function ordenarBotones(texto, etiqueta) {
  const pedidos = [];
  // "Botón 4" → boton4, para poder separar por espacios
  const limpio = (texto ?? '').replace(/bot[oó]n\s+(\d)/gi, 'boton$1');
  for (const parte of limpio.split(/[,;\s]+/).filter(Boolean)) {
    // Acepta también el nombre de una columna del botón: boton4_texto → boton4, texto_whatsapp → whatsapp
    const n = normalizar(parte).replace(/_(texto|url|icono|detalle|etiqueta|campos)$/, '').replace(/^(texto|detalle|etiqueta|mensaje)_/, '');
    const clave = NOMBRES_CLAVE[n];
    if (/^wifi/.test(n)) {
      avisar(`${etiqueta}: el Wi-Fi siempre va después de los botones; no hace falta ponerlo en orden_botones.`);
    } else if (!clave) {
      avisar(`${etiqueta}: "${parte}" no es un botón válido en orden_botones. Usa: pago, catalogo, whatsapp, boton4 a boton${ULTIMO_BOTON_EXTRA} o cumple.`);
    } else if (!pedidos.includes(clave)) pedidos.push(clave);
  }
  return [...pedidos, ...ORDEN_DEFECTO.filter((c) => !pedidos.includes(c))];
}

// Columna qr (B50): números impresos que abren esta tarjeta ("015, 016"). La hoja puede quitar los ceros: 15 → 015.
function numerosQr(texto, etiqueta) {
  const lista = [];
  for (const parte of texto.split(/[,;\s]+/).filter(Boolean)) {
    if (!/^\d{1,6}$/.test(parte)) avisar(`${etiqueta}: el QR "${parte}" no es un número (ej: 015). Se ignora.`);
    else if (!lista.includes(parte.padStart(3, '0'))) lista.push(parte.padStart(3, '0'));
  }
  return lista;
}

async function prepararNegocio(fila, num) {
  const g = (k) => (fila[k] ?? '').trim();
  const etiqueta = `Fila ${num} (${g('id') || 'sin id'})`;

  const id = g('id').toLowerCase();
  if (!slugValido(id)) {
    avisar(`${etiqueta}: el "id" debe usar solo letras minúsculas, números o guiones (ej: 001). Se omite.`);
    return null;
  }
  if (['logos', 'fonts', 'ir', 'panel', 'caja', 'premios', 'cumple'].includes(id)) {
    avisar(`${etiqueta}: "${id}" es un nombre reservado. Se omite.`);
    return null;
  }
  const estado = normalizar(g('estado'));
  // Pausado: no se arma la tarjeta, pero se publica una página "no disponible" (B42) con su nombre y su alias
  if (!['activo', 'si', 'activa'].includes(estado)) {
    const aliasPausado = g('alias').toLowerCase();
    return { id, pausado: true, nombre: g('nombre'), alias: slugValido(aliasPausado) ? aliasPausado : '', qrs: numerosQr(g('qr'), etiqueta) };
  }

  const nombre = g('nombre');
  if (!nombre) {
    avisar(`${etiqueta}: falta el nombre. Se omite.`);
    return null;
  }

  // Color y estilo de fondo
  const color = colorHex(g('color'));
  if (!color) avisar(`${etiqueta}: color inválido "${g('color')}". Usa 6 letras/números como #1F6F5C.`);
  const colorFinal = color ?? COLOR_DEFECTO;

  // Tema: vacío = Mostrador (por defecto); "premium" = negro y oro
  let estilo = normalizar(g('estilo'));
  if (estilo && !PLANTILLAS[estilo]) {
    avisar(`${etiqueta}: el estilo "${g('estilo')}" no existe. Escribe premium o déjalo vacío. Se usa el diseño normal.`);
    estilo = '';
  }

  const alias = g('alias').toLowerCase();
  if (alias && !slugValido(alias)) avisar(`${etiqueta}: el alias "${alias}" no es válido; se ignora.`);

  // Logo
  const logoRes = await prepararLogo(id, g('logo'), etiqueta);
  const logo = logoRes && logoRes !== 'error' ? logoRes : null;

  let fondoLogo = normalizar(g('logo_fondo'));
  let colorPlaca = '';
  if (fondoLogo && !['blanco', 'oscuro', 'sin'].includes(fondoLogo)) {
    avisar(`${etiqueta}: logo_fondo "${g('logo_fondo')}" no existe. Usa blanco, oscuro o sin. Se elige automático.`);
    fondoLogo = '';
  }
  if (!fondoLogo) {
    if (!logo) fondoLogo = 'blanco';
    else if (logo.opaco && logo.fondoEsquina) {
      // El logo trae un fondo liso: la placa toma ese color y no se nota ningún borde
      fondoLogo = 'color';
      colorPlaca = logo.fondoEsquina;
      console.log(`  · ${id}: el logo trae fondo propio (${colorPlaca}); la placa usa ese color.`);
    } else if (logo.opaco) {
      fondoLogo = 'tal'; // fondo degradado o foto: se muestra tal cual, con esquinas redondeadas
      console.log(`  · ${id}: el logo trae un fondo no liso; se muestra tal cual.`);
    } else {
      fondoLogo = logo.claro ? 'oscuro' : 'blanco';
      if (logo.claro) console.log(`  · ${id}: el logo es claro; se pone sobre una placa oscura para que se vea.`);
    }
  }

  // Forma del marco del logo: círculo (sello, por defecto) o cuadrado con esquinas suaves (insignia)
  let formaLogo = normalizar(g('logo_forma'));
  if (['cuadrado', 'cuadrada', 'insignia'].includes(formaLogo)) formaLogo = 'cuadrado';
  else if (!formaLogo || ['circulo', 'redondo', 'sello'].includes(formaLogo)) formaLogo = 'circulo';
  else {
    avisar(`${etiqueta}: logo_forma "${g('logo_forma')}" no existe. Escribe circulo o cuadrado. Se usa circulo.`);
    formaLogo = 'circulo';
  }

  // Botones disponibles (solo los que tienen datos válidos)
  const disponibles = {};
  const texto = (campo, defecto, maximo = MAX_TEXTO_BOTON) => {
    const t = g(campo) || defecto;
    if (t.length > maximo) avisar(`${etiqueta}: el texto "${t.slice(0, 24)}…" de ${campo} tiene ${t.length} letras; en el botón cuadrado caben unas ${maximo}. Acórtalo.`);
    return t;
  };

  const resenas = urlSegura(g('google_resenas'));
  if (resenas === null) avisar(`${etiqueta}: el enlace de reseñas no es válido. Se omite ese botón.`);
  else if (resenas) disponibles.resenas = { icono: 'resenas', texto: texto('texto_resenas', TEXTO_RESENAS_DEFECTO, 45), url: resenas };

  const catalogo = urlSegura(g('catalogo'));
  if (catalogo === null) avisar(`${etiqueta}: el enlace del catálogo no es válido. Se omite ese botón.`);
  else if (catalogo) {
    const icono = elegirIcono({ texto: g('texto_catalogo'), url: catalogo, defecto: 'catalogo', etiqueta, columna: 'catalogo' });
    disponibles.catalogo = { icono, texto: texto('texto_catalogo', TEXTO_ICONO[icono] ?? 'Ver catálogo'), url: catalogo };
  }

  const tel = telefono(g('whatsapp'));
  if (tel === null) avisar(`${etiqueta}: el número de WhatsApp no parece válido. Se omite ese botón.`);
  else if (tel) {
    const msg = g('mensaje_whatsapp') || MENSAJE_DEFECTO;
    disponibles.whatsapp = {
      icono: 'whatsapp',
      texto: texto('texto_whatsapp', 'Escríbenos'),
      url: `https://wa.me/${tel}?text=${encodeURIComponent(msg)}`,
    };
    // B41: WhatsApp es un botón flotante (un círculo), así que no tiene dónde mostrar subtítulo ni etiqueta
    const sobran = ['detalle_whatsapp', 'etiqueta_whatsapp'].filter((c) => g(c));
    if (sobran.length) avisar(`${etiqueta}: ${sobran.join(' y ')} ya no se muestra${sobran.length > 1 ? 'n' : ''}, porque WhatsApp ahora es un botón flotante. Puedes vaciar esa celda.`);
  }

  // Una columna fuera del rango se ignoraría sin que nadie lo note
  for (const columna of Object.keys(fila)) {
    const m = columna.match(/^boton(\d+)_url$/);
    if (m && g(columna) && !BOTONES_EXTRA.includes(m[1])) avisar(`${etiqueta}: la columna ${columna} no se usa. Los botones adicionales van de boton4 a boton${ULTIMO_BOTON_EXTRA}. Se omite.`);
  }

  for (const n of BOTONES_EXTRA) {
    const opciones = opcionesFormulario(g(`boton${n}_url`));
    if (opciones) {
      if (!tel) {
        avisar(`${etiqueta}: boton${n}_url es un formulario, pero falta un número de WhatsApp válido en la columna whatsapp, que es a donde llegan las solicitudes. Se omite.`);
        continue;
      }
      const campos = g(`boton${n}_campos`)
        ? unirOpciones(camposFormulario(g(`boton${n}_campos`), `${etiqueta}: boton${n}_campos`), opciones, `${etiqueta}: el formulario de boton${n}`)
        : camposPorDefecto(opciones, `${etiqueta}: el formulario de boton${n}`);
      let icono = 'formulario';
      const forzado = normalizar(g(`boton${n}_icono`));
      const t = normalizar(g(`boton${n}_texto`));
      if (forzado) {
        const clave = claveIcono(forzado);
        if (clave) icono = clave;
        else avisar(`${etiqueta}: el ícono "${g(`boton${n}_icono`)}" de boton${n}_icono no existe. Se usa el de formulario.`);
      } else if (/reserva|cita|agend|turno|consulta/.test(t)) icono = 'reservas';
      else if (/domicilio|pedido|pide|encarg/.test(t)) icono = 'domicilio';
      disponibles['boton' + n] = {
        icono,
        texto: texto(`boton${n}_texto`, TEXTO_ICONO.formulario),
        url: `#solicitud-${n}`,
        formulario: { id: `solicitud-${n}`, campos, tel },
      };
      continue;
    }
    const url = enlaceBoton(g(`boton${n}_url`));
    if (url === null) avisar(`${etiqueta}: "${g(`boton${n}_url`).slice(0, 40)}" en boton${n}_url no sirve. Usa una página (https://…), un teléfono (3001234567 o tel:+573001234567) o un correo (hola@negocio.com). Se omite.`);
    else if (url) {
      const icono = elegirIcono({
        forzado: normalizar(g(`boton${n}_icono`)),
        texto: g(`boton${n}_texto`),
        url,
        defecto: 'web',
        etiqueta,
        columna: `boton${n}_icono`,
      });
      const porDominio = TEXTO_DOMINIO[new URL(url).hostname.replace(/^www\./, '')];
      disponibles['boton' + n] = { icono, texto: texto(`boton${n}_texto`, porDominio ?? TEXTO_ICONO[icono]), url };
    }
  }

  // Clave del panel de resultados: la inventa el operador y se la da al cliente. Nunca se escribe en la consola.
  let clavePanel = g('clave_panel');
  if (clavePanel && (clavePanel.length < 12 || /\s/.test(clavePanel))) {
    avisar(`${etiqueta}: la clave_panel debe tener al menos 12 letras o números, sin espacios. No se crea el panel.`);
    clavePanel = '';
  }

  // Contar desde (B37): el panel ignora lo anterior a esa fecha (pruebas antes de entregar la tarjeta)
  const contarDesde = leerContarDesde(g('contar_desde'), etiqueta, clavePanel);

  // Clave de la caja (B25 y B38): la usan los empleados para Mis premios y cumpleaños. Nunca se escribe en la consola.
  let claveCaja = g('clave_caja');
  if (claveCaja && (claveCaja.length < 12 || /\s/.test(claveCaja))) {
    avisar(`${etiqueta}: la clave_caja debe tener al menos 12 letras o números, sin espacios. No se crea la caja (sin Mis premios ni cumpleaños).`);
    claveCaja = '';
  }
  if (claveCaja && claveCaja === clavePanel) avisar(`${etiqueta}: clave_caja y clave_panel son iguales. Usa una distinta: la de caja la conocen los empleados.`);

  // Cumpleaños (B31, B38): botón que abre la hoja de inscripción. La lista se maneja en la caja, así que necesita clave_caja.
  const cumple = leerCumple(g, etiqueta, claveCaja);
  if (cumple) {
    disponibles.cumple = {
      icono: 'cumpleanos',
      texto: texto('cumple_texto', 'Tu cumpleaños'),
      url: '#cumple',
      hoja: true,
      detalleDefecto: cumple.premio.length <= MAX_DETALLE ? cumple.premio : '',
    };
  }

  // Pagos (B40): datos para transferir con botón Copiar. La tarjeta no cobra ni pide datos de tarjetas.
  const pago = leerPago(g, etiqueta);
  if (pago) {
    disponibles.pago = {
      icono: 'pago',
      texto: texto('pago_texto', 'Pagar aquí'),
      url: '#pagos',
      hoja: true,
      detalleDefecto: pago.resumen,
    };
  }

  // Subtítulo y etiqueta opcionales: botonN_detalle / botonN_etiqueta, detalle_catalogo / etiqueta_catalogo…
  for (const [clave, b] of Object.entries(disponibles)) {
    if (clave === 'resenas') continue;
    const [colDetalle, colEtiqueta] = clave.startsWith('boton') ? [`${clave}_detalle`, `${clave}_etiqueta`] : [`detalle_${clave}`, `etiqueta_${clave}`];
    b.detalle = g(colDetalle) || b.detalleDefecto || '';
    b.etiqueta = g(colEtiqueta);
    if (b.detalle.length > MAX_DETALLE) avisar(`${etiqueta}: el subtítulo "${b.detalle.slice(0, 24)}…" de ${colDetalle} tiene ${b.detalle.length} letras; caben unas ${MAX_DETALLE}. Acórtalo.`);
    if (b.etiqueta.length > MAX_ETIQUETA) avisar(`${etiqueta}: la etiqueta "${b.etiqueta}" de ${colEtiqueta} tiene ${b.etiqueta.length} letras; caben unas ${MAX_ETIQUETA} (ej: Nuevo). Acórtala.`);
  }

  const premios = leerPremios(g, etiqueta, claveCaja);
  if (claveCaja && !premios && !cumple) avisar(`${etiqueta}: hay clave_caja pero no hay Mis premios ni cumpleaños. No se crea la caja.`);

  let lienzo = normalizar(g('lienzo'));
  if (lienzo && !LIENZOS.includes(lienzo)) {
    avisar(`${etiqueta}: el lienzo "${g('lienzo')}" no existe. Escribe ${LIENZOS.join(', ')} o déjalo vacío. Se usa sin lienzo.`);
    lienzo = '';
  }

  const botones = ordenarBotones(g('orden_botones'), etiqueta)
    .map((clave) => disponibles[clave] && { ...disponibles[clave], clave })
    .filter(Boolean);

  if (botones.length === 0) {
    avisar(`${etiqueta}: no tiene ningún botón con datos válidos. Se omite.`);
    return null;
  }

  const titular = g('titular') || TITULAR_DEFECTO;
  if (titular.length > 32) avisar(`${etiqueta}: el titular tiene ${titular.length} letras; en letra grande se verá muy largo. Acórtalo.`);

  // Redes sociales: círculos con el ícono de cada red, al final de la página
  const redes = [];
  for (const red of REDES) {
    const url = enlaceRed(red, g(red.clave));
    if (url === null) avisar(`${etiqueta}: "${g(red.clave)}" no es un enlace ni un usuario de ${red.nombre}. Se omite.`);
    else if (url) redes.push({ clave: red.clave, nombre: red.nombre, url });
  }

  // Si el logo ya trae el nombre escrito, el nombre no se repite en pantalla (sigue ahí para lectores de pantalla y Google)
  let nombreEnLogo = ['si', 'yes'].includes(normalizar(g('nombre_en_logo')));
  if (nombreEnLogo && !logo) {
    avisar(`${etiqueta}: nombre_en_logo dice "si" pero no hay logo. Se muestra el nombre.`);
    nombreEnLogo = false;
  }

  // Un color de marca casi blanco borra el toldo, la placa del logo y los círculos de redes.
  // Si el logo tiene un color con carácter, ese pasa a ser el principal.
  let marca = colorFinal;
  if (luminancia(colorFinal) > 0.7) {
    if (logo?.secundario && luminancia(logo.secundario) < 0.45) {
      marca = logo.secundario;
      avisar(`${etiqueta}: el color ${colorFinal} es casi blanco y la tarjeta se perdería. Se usa el color del logo (${marca}). Escribe ese color en la columna color para que quede fijo.`);
    } else {
      avisar(`${etiqueta}: el color ${colorFinal} es casi blanco y el toldo casi no se verá. Usa el color fuerte de la marca.`);
    }
  }

  // Color secundario automático: el color con carácter del logo, si se distingue del principal.
  // Si no hay, el mismo color principal. En los dos casos se oscurece solo si hace falta para leerse sobre el tiquete.
  const secundario = logo?.secundario && distanciaColor(logo.secundario, marca) > 60 ? logo.secundario : marca;
  const paleta = paletaMarca(marca, secundario);

  // Botones que se confunden entre sí: misma red dos veces, o textos que empiezan igual ("Pedir" y "Pedidos")
  const dominio = (u) => (u.startsWith('#') ? '' : new URL(u).hostname.replace(/^www\./, '')); // un formulario no tiene dominio
  const acciones = botones.filter((b) => b.icono !== 'resenas');
  for (const b of acciones) {
    const red = dominio(b.url) && redes.find((r) => dominio(r.url) === dominio(b.url));
    if (red) avisar(`${etiqueta}: el botón "${b.texto}" lleva a ${red.nombre}, que ya sale en los círculos de redes. Quita uno de los dos.`);
  }
  const inicios = acciones.map((b) => normalizar(b.texto).replace(/^_+/, '').replace(/^(ver|el|la|los|las|tu|su)_/, '').slice(0, 4));
  inicios.forEach((x, i) => {
    const j = inicios.indexOf(x);
    if (x.length === 4 && j < i) avisar(`${etiqueta}: los botones "${acciones[j].texto}" y "${acciones[i].texto}" se parecen y el cliente puede confundirlos. Cambia uno.`);
  });
  if (/[.,;:]\s*[!?¡¿]/.test(titular)) avisar(`${etiqueta}: el titular "${titular}" tiene un signo de más (por ejemplo ". !"). Revísalo.`);

  const portada = await prepararPortada(id, g('portada'), etiqueta);

  // Wi-Fi para clientes: se muestra al tocar el botón, sin JavaScript
  let wifi = null;
  if (g('wifi_red') || g('wifi_clave')) {
    if (!g('wifi_red')) avisar(`${etiqueta}: hay clave de Wi-Fi pero falta el nombre de la red (wifi_red). Se omite el Wi-Fi.`);
    else wifi = { red: g('wifi_red'), clave: g('wifi_clave') };
  }

  return {
    id,
    alias: alias && slugValido(alias) ? alias : '',
    qrs: numerosQr(g('qr'), etiqueta),
    ...paleta,
    portada,
    wifi,
    nombre,
    slogan: g('slogan'),
    titular,
    notaResenas: g('nota_resenas') || NOTA_RESENAS_DEFECTO,
    color: marca,
    logo,
    fondoLogo,
    colorPlaca,
    formaLogo,
    resena: botones.find((b) => b.icono === 'resenas') ?? null,
    botones: botones.filter((b) => b.icono !== 'resenas'),
    redes,
    nombreEnLogo,
    lienzo,
    clavePanel,
    claveCaja,
    contarDesde,
    premios,
    cumple,
    pago,
    whatsapp: tel || '',
    estilo: estilo || 'mostrador',
  };
}

// ---------- Contar desde (B37) ----------
// Acepta 2026-12-01 o 1/12/2026 (día/mes/año, como escribe la fecha Google Sheets en Colombia). Devuelve AAAA-MM-DD o ''.
function leerContarDesde(valor, etiqueta, clavePanel) {
  const v = (valor ?? '').trim();
  if (!v) return '';
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  let anio, mes, dia;
  if (m) [, anio, mes, dia] = m.map(Number);
  else if ((m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [, dia, mes, anio] = m.map(Number);
  const d = m ? new Date(Date.UTC(anio, mes - 1, dia)) : null;
  if (!d || d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) {
    avisar(`${etiqueta}: contar_desde "${v}" no es una fecha válida. Escríbela como 1/12/2026. El panel cuenta todo.`);
    return '';
  }
  if (!clavePanel) avisar(`${etiqueta}: contar_desde solo sirve con clave_panel. Se ignora.`);
  const texto = d.toISOString().slice(0, 10);
  const hoyCol = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  if (texto > hoyCol) avisar(`${etiqueta}: contar_desde (${texto}) es una fecha futura. Hasta ese día el panel sale en cero.`);
  return clavePanel ? texto : '';
}

// ---------- Mis premios: tarjeta de sellos por visitas o compras (B25) ----------
// El cliente ve sus sellos y un código; el empleado suma el sello en la página de caja, con clave_caja.
const MIN_SELLOS = 3;
const MAX_SELLOS = 12;
const MAX_PREMIO = 28; // "Corte gratis": solo lo ve el empleado en la caja, nunca el cliente
const MAX_VIGENCIA = 40;
const ICONO_SELLO_DEFECTO = 'hecho';

// Pesos sin puntos ni signos: "$25.000" → 25000
function pesosEnteros(valor) {
  const limpio = String(valor ?? '').replace(/[$\s.,]/g, '').replace(/cop$/i, '');
  return /^\d{3,9}$/.test(limpio) ? Number(limpio) : null;
}
const formatoPesos = (n) => '$' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function leerPremios(g, etiqueta, claveCaja) {
  const columnas = ['premio', 'premio_tipo', 'premio_meta', 'premio_valor_sello', 'premio_vigencia', 'premio_icono'];
  if (!columnas.some((c) => g(c))) return null;
  // La tarjeta nunca dice cuál es el premio: el cliente "reclama su obsequio" y el negocio decide qué le da.
  // La columna premio es opcional y solo la verá el empleado en la página de caja (B25c).
  const premio = g('premio');
  if (premio.length > MAX_PREMIO) avisar(`${etiqueta}: el premio "${premio.slice(0, 24)}…" tiene ${premio.length} letras; caben unas ${MAX_PREMIO}. Acórtalo.`);

  let tipo = normalizar(g('premio_tipo')) || 'visitas';
  if (['visita', 'visitas'].includes(tipo)) tipo = 'visitas';
  else if (['compra', 'compras'].includes(tipo)) tipo = 'compras';
  else {
    avisar(`${etiqueta}: premio_tipo "${g('premio_tipo')}" no existe. Escribe visitas o compras. Se usa visitas.`);
    tipo = 'visitas';
  }

  const meta = Number(g('premio_meta'));
  if (!Number.isInteger(meta) || meta < MIN_SELLOS || meta > MAX_SELLOS) {
    avisar(`${etiqueta}: premio_meta debe ser el número de sellos para ganar, de ${MIN_SELLOS} a ${MAX_SELLOS} (ej: 8). No se muestra "Mis premios".`);
    return null;
  }

  let valorSello = null;
  if (tipo === 'compras') {
    valorSello = pesosEnteros(g('premio_valor_sello'));
    if (!valorSello) {
      avisar(`${etiqueta}: con premio_tipo = compras, premio_valor_sello dice cuánto vale cada sello en pesos (ej: 25000). No se muestra "Mis premios".`);
      return null;
    }
  } else if (g('premio_valor_sello')) {
    avisar(`${etiqueta}: premio_valor_sello solo se usa con premio_tipo = compras. Se ignora.`);
  }

  const vigencia = g('premio_vigencia');
  if (vigencia.length > MAX_VIGENCIA) avisar(`${etiqueta}: premio_vigencia tiene ${vigencia.length} letras; caben unas ${MAX_VIGENCIA} (ej: 31 de diciembre de 2026). Acórtala.`);

  // Ícono de cada sello: uno de los genéricos (no marcas). Sin él, un visto bueno.
  let icono = ICONO_SELLO_DEFECTO;
  if (g('premio_icono')) {
    const clave = claveIcono(g('premio_icono'));
    if (clave && ICONOS[clave]) icono = clave;
    else avisar(`${etiqueta}: el ícono "${g('premio_icono')}" de premio_icono no sirve para los sellos. Usa uno como tijeras, cafe, corazon, mascotas o salud. Se usa el visto bueno.`);
  }

  // La clave ya se revisó en prepararNegocio (si era inválida, ya avisó)
  if (!claveCaja) {
    if (!g('clave_caja')) avisar(`${etiqueta}: falta clave_caja (la clave con la que el empleado suma sellos, 12 letras o números o más). No se muestra "Mis premios".`);
    return null;
  }

  return { premio, tipo, meta, valorSello, vigencia, icono };
}

const SELLO_HECHO = '<path d="M5 12.5l4.5 4.5L19 7.5"/>';

function htmlPremiosPieza(n) {
  const p = n.premios;
  if (!p) return '';
  const puntos = '<i></i>'.repeat(p.meta);
  return (
    `<a class="mp" href="#premios" aria-haspopup="dialog">` +
    `<span class="ic">${svgIcono('premio')}</span>` +
    `<span class="mp-txt"><span class="tx">Mis premios</span>` +
    `<span class="det">Junta ${p.meta} sellos y reclama tu obsequio</span>` +
    `<span class="mp-pts" aria-hidden="true">${puntos}</span></span></a>`
  );
}

function htmlPremiosHoja(n) {
  const p = n.premios;
  if (!p) return '';
  const icono = p.icono === ICONO_SELLO_DEFECTO ? SELLO_HECHO : ICONOS[p.icono];
  let sellos = '';
  for (let i = 1; i <= p.meta; i++) sellos += `<li class="pr-sello" data-n="${i}"><span class="pr-num">${i}</span><svg viewBox="0 0 24 24" aria-hidden="true">${icono}</svg></li>`;
  sellos += `<li class="pr-sello pr-final"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONOS.regalo}</svg><span class="pr-oculto">Tu obsequio</span></li>`;
  const total = p.meta + 1;
  const columnas = total % 4 === 0 || total > 9 ? 4 : total % 3 === 0 ? 3 : 4;
  const como =
    p.tipo === 'compras'
      ? `Un sello por cada ${formatoPesos(p.valorSello)} en compras. Al juntar ${p.meta}, <b>reclama tu obsequio</b> en caja.`
      : `Un sello por visita. Al juntar ${p.meta}, <b>reclama tu obsequio</b> en caja.`;
  const fino = [p.vigencia && `Vence: ${esc(p.vigencia)}`, 'Un sello por día'].filter(Boolean).join(' · ');
  return (
    `<div class="hoja hoja-premios" id="premios" role="dialog" aria-modal="true" aria-labelledby="premios-t" data-id="${n.id}" data-meta="${p.meta}">` +
    `<a class="hoja-velo" href="#" tabindex="-1" aria-hidden="true"></a>` +
    `<div class="hoja-caja" tabindex="-1">` +
    `<a class="hoja-x" href="#" aria-label="Cerrar">${X_CERRAR}</a>` +
    `<h2 class="hoja-tit" id="premios-t">Mis premios</h2>` +
    `<p class="pr-sub">${esc(n.nombre)}</p>` +
    `<p class="pr-grande" data-avance aria-live="polite">Junta <em>${p.meta} sellos</em></p>` +
    `<p class="pr-como">${como}</p>` +
    `<ol class="pr-sellos pr-c${columnas}" data-meta="${p.meta}">${sellos}</ol>` +
    // El código lo crea y lo muestra SCRIPT_PREMIOS; sin JavaScript no hay código y se explica por qué
    `<div class="pr-codigo" hidden><span class="pr-et">Tu código</span><b data-codigo></b><span class="pr-ayuda">Muéstralo en caja para sumar tu sello</span></div>` +
    // B36: el enlace lo arma SCRIPT_PREMIOS con el código; en el chat queda el enlace que recupera la tarjeta
    `<a class="fm-enviar pr-guardar" href="#" target="_blank" rel="noopener" hidden>${svgIcono('whatsapp')}Guardar mi código en WhatsApp</a>` +
    `<p class="pr-guardar-ayuda" hidden>Mándatelo a ti: en WhatsApp elige tu propio chat (sale como «Tú»). Si borras el navegador o cambias de celular, abre ese enlace y recuperas tus sellos.</p>` +
    `<p class="pr-sin-js">Para ver tu código, abre esta tarjeta en el navegador del celular (Chrome o Safari).</p>` +
    `<p class="pr-fino">${fino}. Si pierdes tu código, en caja lo recuperan con tu celular.</p>` +
    `</div></div>`
  );
}

// ---------- Cumpleaños (B31) ----------
// El cliente se inscribe con nombre, celular y mes (nunca la fecha completa) y una casilla de autorización.
// El formulario se envía normal (sin JavaScript) a /cumple/<id>, que lo guarda en la base y responde "Listo".
// La lista solo la ve el dueño en su panel. Columnas: cumple (el regalo), cumple_condiciones y cumple_texto.
const MAX_CUMPLE = 60;
const MAX_CONDICIONES = 160;
const MESES_CUMPLE = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const POLITICA_URL = 'https://fides-link.com/privacidad';
const TERMINOS_URL = 'https://fides-link.com/terminos';
// B33: en todas las tarjetas, en letra pequeña al final, para que no compita con la reseña
const LEGAL_HTML = `<p class="pie legal"><a href="${POLITICA_URL}" rel="noopener">Privacidad</a> · <a href="${TERMINOS_URL}" rel="noopener">Términos</a></p>`;
// ---------- Pagos (B40) ----------
// Columnas pago_*: llave Bre-B, Nequi, Daviplata y una cuenta de banco, con el titular. Se muestran en una hoja (#pagos)
// con botón Copiar. Nada se cobra en la tarjeta: el cliente paga desde la app de su banco o billetera.
const MAX_TITULAR_PAGO = 40;
const MAX_LLAVE = 40;
const MAX_BANCO = 30;
function celularPago(valor) {
  let d = (valor ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('573')) d = d.slice(2);
  return /^3\d{9}$/.test(d) ? d : null;
}
const celularVisible = (d) => `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
function leerPago(g, etiqueta) {
  const medios = [];
  const llave = g('pago_breb').replace(/\s+/g, '');
  if (llave) {
    if (llave.length > MAX_LLAVE) avisar(`${etiqueta}: la llave Bre-B de pago_breb tiene ${llave.length} letras; caben unas ${MAX_LLAVE}. Se omite.`);
    else medios.push({ corto: 'Bre-B', nombre: 'Llave Bre-B', dato: llave, copiar: llave, nota: 'Desde cualquier banco o billetera' });
  }
  for (const [col, nombre] of [['pago_nequi', 'Nequi'], ['pago_daviplata', 'Daviplata']]) {
    if (!g(col)) continue;
    const d = celularPago(g(col));
    if (!d) avisar(`${etiqueta}: "${g(col)}" en ${col} no parece un celular de 10 dígitos (ej. 3001234567). Se omite.`);
    else medios.push({ corto: nombre, nombre, dato: celularVisible(d), copiar: d });
  }
  const banco = g('pago_banco');
  const cuenta = g('pago_cuenta').replace(/[\s.-]/g, '');
  if (banco || cuenta) {
    if (!banco || !cuenta) avisar(`${etiqueta}: para la cuenta de banco se necesitan pago_banco (ej. Bancolombia ahorros) y pago_cuenta. Se omite.`);
    else if (!/^\d{6,20}$/.test(cuenta)) avisar(`${etiqueta}: "${g('pago_cuenta')}" en pago_cuenta debe tener solo números (6 a 20). Se omite.`);
    else {
      if (banco.length > MAX_BANCO) avisar(`${etiqueta}: pago_banco tiene ${banco.length} letras; caben unas ${MAX_BANCO}. Acórtalo.`);
      medios.push({ corto: 'Banco', nombre: banco, dato: cuenta, copiar: cuenta });
    }
  }
  const titular = g('pago_titular');
  const opcionales = ['pago_texto', 'detalle_pago', 'etiqueta_pago'].filter((c) => g(c));
  if (!medios.length) {
    if (titular || opcionales.length) avisar(`${etiqueta}: hay datos de pagos pero ningún medio válido (pago_breb, pago_nequi, pago_daviplata o pago_banco con pago_cuenta). No se muestra el botón.`);
    return null;
  }
  if (titular.length > MAX_TITULAR_PAGO) avisar(`${etiqueta}: pago_titular tiene ${titular.length} letras; caben unas ${MAX_TITULAR_PAGO}. Acórtalo.`);
  // Subtítulo automático con los medios que tiene, si cabe: "Bre-B · Nequi · Daviplata"
  let resumen = '';
  for (const m of medios) {
    const siguiente = resumen ? `${resumen} · ${m.corto}` : m.corto;
    if (siguiente.length > MAX_DETALLE) break;
    resumen = siguiente;
  }
  return { titular, medios, resumen };
}

const COPIAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 5.5v-1a1 1 0 0 0-1-1h-10a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1"/></svg>';
function htmlPagoHoja(n) {
  const p = n.pago;
  if (!p || !n.botones.some((b) => b.clave === 'pago')) return '';
  const filas = p.medios
    .map(
      (m) =>
        `<li class="pg-fila"><div class="pg-q"><span class="pg-medio">${esc(m.nombre)}</span><span class="pg-dato">${esc(m.dato)}</span>` +
        (m.nota ? `<span class="pg-nota">${esc(m.nota)}</span>` : '') +
        `</div><button class="pg-copiar" type="button" data-copiar="${esc(m.copiar)}" aria-label="Copiar ${esc(m.nombre)}">${COPIAR}<span aria-live="polite">Copiar</span></button></li>`
    )
    .join('');
  const sub = (p.titular ? `A nombre de <b>${esc(p.titular)}</b>. ` : '') + 'Copia el dato y paga desde tu app.';
  // El comprobante va al mismo WhatsApp del negocio; sin número, no hay botón
  const comprobante = n.whatsapp
    ? `<a class="fm-enviar pg-comprobante" href="https://wa.me/${n.whatsapp}?text=${encodeURIComponent('Hola, te envío el comprobante de pago.')}" target="_blank" rel="noopener">${svgIcono('whatsapp')}Enviar comprobante</a>`
    : '';
  return (
    `<div class="hoja hoja-pago" id="pagos" role="dialog" aria-modal="true" aria-labelledby="pagos-t">` +
    `<a class="hoja-velo" href="#" tabindex="-1" aria-hidden="true"></a>` +
    `<div class="hoja-caja" tabindex="-1">` +
    `<a class="hoja-x" href="#" aria-label="Cerrar">${X_CERRAR}</a>` +
    `<h2 class="hoja-tit" id="pagos-t">Pagar a ${esc(n.nombre)}</h2>` +
    `<p class="pg-sub">${sub}</p>` +
    `<ul class="pg-lista">${filas}</ul>` +
    comprobante +
    `<p class="fm-priv">${esc(n.nombre)} nunca te pedirá claves ni códigos.</p>` +
    `</div></div>`
  );
}

// Copiar el dato con un toque. Sin JavaScript los botones no se ven y el dato se selecciona completo al tocarlo.
const SCRIPT_PAGOS = `<script>
(function () {
  var botones = document.querySelectorAll('[data-copiar]');
  function listo(b) {
    var t = b.querySelector('span');
    b.className = 'pg-copiar ok';
    t.textContent = 'Copiado';
    setTimeout(function () { b.className = 'pg-copiar'; t.textContent = 'Copiar'; }, 2000);
  }
  function respaldo(b, v) {
    var a = document.createElement('textarea');
    a.value = v; a.setAttribute('readonly', ''); a.style.position = 'absolute'; a.style.left = '-9999px';
    document.body.appendChild(a); a.select();
    try { if (document.execCommand('copy')) listo(b); } catch (e) {}
    document.body.removeChild(a);
  }
  for (var i = 0; i < botones.length; i++) botones[i].addEventListener('click', function () {
    var b = this, v = b.getAttribute('data-copiar');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(function () { listo(b); }, function () { respaldo(b, v); });
    else respaldo(b, v);
  });
})();
</script>`;

// El mismo texto lo arma servidor/cumple.js y lo guarda junto a cada inscripción
const textoAutorizacion = (nombre) =>
  `Autorizo a ${nombre} a guardar mi nombre, celular y mes de cumpleaños para darme este beneficio y saludarme en mi mes, según la política de privacidad.`;

function leerCumple(g, etiqueta, claveCaja) {
  const premio = g('cumple');
  const condiciones = g('cumple_condiciones');
  if (!premio) {
    if (condiciones || g('cumple_texto')) avisar(`${etiqueta}: hay datos de cumpleaños pero falta la columna cumple (el regalo, ej: 50% en el mes de tu cumpleaños). No se muestra el botón.`);
    return null;
  }
  if (!claveCaja) {
    if (!g('clave_caja')) avisar(`${etiqueta}: el cumpleaños necesita clave_caja, porque la lista de inscritos se maneja en la caja. No se muestra el botón.`);
    return null;
  }
  if (premio.length > MAX_CUMPLE) avisar(`${etiqueta}: el regalo de cumpleaños tiene ${premio.length} letras; caben unas ${MAX_CUMPLE}. Acórtalo.`);
  if (condiciones.length > MAX_CONDICIONES) avisar(`${etiqueta}: cumple_condiciones tiene ${condiciones.length} letras; caben unas ${MAX_CONDICIONES}. Acórtalas.`);
  return { premio, condiciones };
}

function htmlCumpleHoja(n) {
  const c = n.cumple;
  const b = n.botones.find((x) => x.clave === 'cumple');
  if (!c || !b) return '';
  const accion = (contadorListo() ? CONTADOR_URL : '') + `/cumple/${n.id}`;
  const meses = MESES_CUMPLE.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
  const campo = (cid, et, control) => `<div class="fm-campo"><label class="fm-et" for="${cid}">${et}</label>${control}</div>`;
  return (
    `<div class="hoja hoja-cumple" id="cumple" role="dialog" aria-modal="true" aria-labelledby="cumple-t">` +
    `<a class="hoja-velo" href="#" tabindex="-1" aria-hidden="true"></a>` +
    `<form class="hoja-caja" action="${esc(accion)}" method="post" tabindex="-1">` +
    `<a class="hoja-x" href="#" aria-label="Cerrar">${X_CERRAR}</a>` +
    `<h2 class="hoja-tit" id="cumple-t">${esc(b.texto)}</h2>` +
    `<p class="cu-premio"><span class="cu-ic">${svgIcono('cumpleanos')}</span><span>${esc(c.premio)}</span></p>` +
    (c.condiciones ? `<p class="cu-cond">${esc(c.condiciones)}</p>` : '') +
    campo('cumple-nombre', 'Tu nombre', `<input id="cumple-nombre" name="nombre" type="text" maxlength="40" autocomplete="given-name" required>`) +
    campo('cumple-cel', 'Tu celular', `<input id="cumple-cel" name="celular" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" placeholder="300 123 4567" required>`) +
    campo('cumple-mes', 'Mes de tu cumpleaños', `<select id="cumple-mes" name="mes" required><option value="">Elige el mes</option>${meses}</select>`) +
    `<label class="cu-casilla"><input type="checkbox" name="autorizo" value="si" required>` +
    `<span>${esc(textoAutorizacion(n.nombre)).replace('política de privacidad', `<a href="${POLITICA_URL}" target="_blank" rel="noopener">política de privacidad</a>`)}</span></label>` +
    `<button class="fm-enviar cu-enviar" type="submit">Inscribirme</button>` +
    `<p class="fm-priv">Solo el mes, nunca la fecha completa. Puedes pedir en el negocio que borren tus datos.</p>` +
    `</form></div>`
  );
}

const ESTRELLA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8l3 6.9 7.4.7-5.6 4.9 1.7 7.3L12 17.6 5.5 21.6l1.7-7.3L1.6 9.4l7.4-.7z"/></svg>';
const FLECHA = '<svg class="fl" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>';
// "G" de Google, sin modificar (Google permite usarla para pedir reseñas)
const G_GOOGLE =
  '<svg class="g" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

// Con contador, los enlaces web pasan por /ir/ para sumar el toque. Teléfono, correo y formularios van directo.
const contadorListo = () => Boolean(CONTADOR_URL) && urlSegura(CONTADOR_URL + '/') === CONTADOR_URL + '/';
function enlace(id, clave, url) {
  return contadorListo() && /^https:\/\//.test(url) ? `${CONTADOR_URL}/ir/${id}/${clave}` : url;
}

// WhatsApp va flotante (B41): fijo abajo a la derecha, fuera del mosaico. Pasa por el contador como los demás.
const mosaico = (n) => n.botones.filter((b) => b.clave !== 'whatsapp');
function htmlWhatsappFlotante(n) {
  const b = n.botones.find((x) => x.clave === 'whatsapp');
  if (!b) return '';
  return `<a class="wa-flota" href="${esc(enlace(n.id, b.clave, b.url))}" rel="noopener" aria-label="${esc(b.texto)} por WhatsApp" title="${esc(b.texto)}">${svgIcono('whatsapp')}</a>`;
}

function htmlBotones(botones, id) {
  return botones
    .map(
      // La primera acción va a todo el ancho, llena del color de la marca; las demás, en mosaico
      (b, i) =>
        `<a class="tl${i === 0 ? ' pri' : ''}" href="${esc(enlace(id, b.clave, b.url))}"${b.formulario || b.hoja ? ' aria-haspopup="dialog"' : ' rel="noopener"'}>` +
        `<span class="ic">${svgIcono(b.icono)}</span>` +
        (b.detalle
          ? `<span class="txs"><span class="tx">${esc(b.texto)}</span><span class="det">${esc(b.detalle)}</span></span>`
          : `<span class="tx">${esc(b.texto)}</span>`) +
        (b.etiqueta ? `<span class="eti">${esc(b.etiqueta)}</span>` : '') +
        `</a>`
    )
    .join('\n      ');
}

function htmlResena(n) {
  if (!n.resena) return '';
  return (
    // Sin "cinco estrellas": la calificación la elige el cliente en Google, aquí no se sugiere ninguna
    `<a class="res" href="${esc(enlace(n.id, 'resenas', n.resena.url))}" rel="noopener" aria-label="${esc(n.resena.texto)}. Abre Google para calificar">` +
    `<span class="arr">${G_GOOGLE}<span>${esc(n.resena.texto)}</span></span>` +
    `<span class="est" aria-hidden="true">${ESTRELLA.repeat(5)}</span>` +
    // Un botón claro: las estrellas son adorno, la calificación se elige en Google
    `<span class="cta">Calificar en Google${FLECHA}</span>` +
    `<span class="nota">${esc(n.notaResenas)}</span></a>`
  );
}

// <details> abre y cierra sin JavaScript. La clave se selecciona completa con un toque para copiarla.
function htmlWifi(wifi) {
  if (!wifi) return '';
  const clave = wifi.clave
    ? `<span class="wf-dato"><span class="wf-et">Clave</span><span class="wf-clave">${esc(wifi.clave)}</span></span>`
    : `<span class="wf-dato"><span class="wf-et">Clave</span><span>Red abierta, sin clave</span></span>`;
  return (
    `<details class="wifi"><summary><span class="ic">${svgIcono('wifi')}</span><span class="tx">Wi-Fi gratis</span></summary>` +
    `<div class="wf-panel"><span class="wf-dato"><span class="wf-et">Red</span><span class="wf-red">${esc(wifi.red)}</span></span>${clave}</div></details>`
  );
}

// ---------- Formulario a WhatsApp ----------
// Sin JavaScript: el botón abre la hoja con :target y el cliente llena una sola caja con la plantilla ya escrita,
// que se envía tal cual a WhatsApp (formulario GET a api.whatsapp.com/send, que lee "phone" y "text").
// Con JavaScript (casi siempre): la caja se cambia por botones de motivo, nombre y detalle, y el mensaje sale ordenado.
const X_CERRAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ENCABEZADO_SOLICITUD = '*NUEVA SOLICITUD WEB*';

// Fecha u hora que pide el cliente: la tarjeta no sabe si está libre, lo confirma el negocio
const esAgenda = (c) => ['date', 'time', 'datetime-local'].includes(c.tipo) && !/nacimiento|cumple/.test(normalizar(c.etiqueta));

function htmlCampo(c, i, id, conAviso) {
  const cid = `${id}-c${i}`;
  const op = c.opcional ? ' <span class="fm-op">(opcional)</span>' : '';
  const datos = ` data-et="${esc(c.enMensaje)}" data-tipo="${c.tipo}" data-pos="${c.pos ?? i}"${c.opcional ? '' : ' data-req="1"'}`;
  const error = `<p class="fm-error" id="${cid}-e">${c.tipo === 'botones' || c.tipo === 'desplegable' ? 'Elige una opción.' : 'Completa este dato.'}</p>`;
  // Casilla para contar más sobre la opción elegida; el script la muestra al elegir
  const nota = c.opciones.length && c.comentario != null
    ? `<div class="fm-com" hidden><label class="fm-et" for="${cid}-n">Cuéntanos más <span class="fm-op">(opcional)</span></label><input class="fm-nota" id="${cid}-n" type="text" maxlength="120"${c.comentario ? ` placeholder="Ej. ${esc(c.comentario)}"` : ''}></div>`
    : '';
  if (c.tipo === 'botones') {
    return (
      `<fieldset class="fm-campo"${datos}><legend class="fm-et">${esc(c.etiqueta)}${op}</legend><div class="fm-chips">` +
      c.opciones.map((o) => `<label><input type="radio" name="${cid}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('') +
      `</div>${error}${nota}</fieldset>`
    );
  }
  let control;
  const req = c.opcional ? '' : ' aria-required="true"';
  const desc = ` aria-describedby="${cid}-e"`;
  if (c.tipo === 'desplegable') {
    control = `<select id="${cid}"${req}${desc}><option value="">Elige una opción</option>${c.opciones.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`;
  } else if (c.tipo === 'largo') {
    control = `<textarea id="${cid}" rows="2" maxlength="300"${req}${desc}></textarea>`;
  } else {
    const tipo = { numero: 'text', text: 'text' }[c.tipo] ?? c.tipo;
    const extra =
      c.tipo === 'numero' ? ' inputmode="numeric"'
      : c.tipo === 'tel' ? ' autocomplete="tel"'
      : c.tipo === 'email' ? ' autocomplete="email"'
      : c.tipo === 'text' && /quien|nombre/.test(normalizar(c.etiqueta)) ? ' autocomplete="name"' : '';
    control = `<input id="${cid}" type="${tipo}" maxlength="120"${extra}${req}${desc}>`;
  }
  return `<div class="fm-campo"${datos}><label class="fm-et" for="${cid}">${esc(c.etiqueta)}${op}</label>${control}${error}${nota}${conAviso ? '<p class="fm-aviso">Es una sugerencia: te confirmamos por WhatsApp si está disponible.</p>' : ''}</div>`;
}

// "¿Por quién…?" no lleva dos puntos; "Intención" sí
const conDosPuntos = (e) => (/[?:]$/.test(e) ? e : e + ':');

function htmlFormulario(b) {
  const { id, campos, tel } = b.formulario;
  const ultimaAgenda = campos.map(esAgenda).lastIndexOf(true); // el aviso sale una sola vez, en la última
  const plantilla =
    `${ENCABEZADO_SOLICITUD}\n*${b.texto}*\n\n` +
    campos.map((c) => conDosPuntos(c.etiqueta) + (c.opciones.length ? ` (${c.opciones.join(' / ')})` : '') + ' ').join('\n');
  return (
    `<div class="hoja" id="${id}" role="dialog" aria-modal="true" aria-labelledby="${id}-t">` +
    `<a class="hoja-velo" href="#" tabindex="-1" aria-hidden="true"></a>` +
    `<form class="hoja-caja" action="https://api.whatsapp.com/send" method="get" target="_blank" data-wa="${tel}" tabindex="-1" novalidate>` +
    `<input type="hidden" name="phone" value="${tel}">` +
    `<a class="hoja-x" href="#" aria-label="Cerrar">${X_CERRAR}</a>` +
    `<h2 class="hoja-tit" id="${id}-t">${esc(b.texto)}</h2>` +
    `<div class="fm-sin-js"><label class="fm-et" for="${id}-txt">Completa después de cada pregunta</label>` +
    `<textarea id="${id}-txt" name="text" rows="${Math.min(4 + campos.length, 11)}">${esc(plantilla)}</textarea></div>` +
    `<div class="fm-con-js" hidden>${campos.map((c, i) => htmlCampo(c, i, id, i === ultimaAgenda)).join('')}</div>` +
    `<button class="fm-enviar" type="submit">${svgIcono('whatsapp')}Enviar por WhatsApp</button>` +
    `<p class="fm-priv">Se abre WhatsApp con tu mensaje. No guardamos tus datos.</p>` +
    `</form></div>`
  );
}

// Script mínimo (ES5, sin librerías), solo en las tarjetas que tienen formulario.
// Si no corre, la hoja sigue funcionando con la caja única.
const SCRIPT_FORMULARIO = `<script>
(function () {
  var d = document, raiz = d.documentElement, abierta = null, origen = null;
  if (!d.querySelector || !window.encodeURIComponent || !raiz.classList) return;
  raiz.classList.add('js');
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  function dos(n) { return (n < 10 ? '0' : '') + n; }
  function hora12(t) {
    var p = t.split(':'), h = +p[0], m = p[1];
    if (isNaN(h) || !m) return t;
    return (h % 12 || 12) + ':' + m.slice(0, 2) + (h < 12 ? ' a. m.' : ' p. m.');
  }
  // "2026-11-15T07:00" → "domingo 15 de noviembre de 2026, 7:00 a. m." (los celulares viejos sin calendario dejan el texto tal cual)
  function legible(tipo, v) {
    if (tipo === 'time') return hora12(v);
    if (tipo !== 'date' && tipo !== 'datetime-local') return v;
    var p = v.split('T'), f = p[0].split('-');
    if (f.length !== 3) return v;
    var a = +f[0], me = +f[1], di = +f[2], fecha = new Date(a, me - 1, di);
    if (isNaN(fecha.getTime()) || !MESES[me - 1]) return v;
    return DIAS[fecha.getDay()] + ' ' + di + ' de ' + MESES[me - 1] + ' de ' + a + (p[1] ? ', ' + hora12(p[1]) : '');
  }
  function cerrar() {
    if (!abierta) return;
    abierta.classList.remove('abierta');
    raiz.classList.remove('con-hoja');
    if (location.hash === '#' + abierta.id && history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    abierta = null;
    if (origen) origen.focus();
  }
  function abrir(h, o) {
    cerrar();
    abierta = h; origen = o;
    // No se puede pedir una fecha que ya pasó
    var hoy = new Date(), dia = hoy.getFullYear() + '-' + dos(hoy.getMonth() + 1) + '-' + dos(hoy.getDate());
    var fechas = h.querySelectorAll('input[type=date], input[type=datetime-local]');
    for (var i = 0; i < fechas.length; i++) fechas[i].min = fechas[i].type === 'date' ? dia : dia + 'T00:00';
    h.classList.add('abierta');
    raiz.classList.add('con-hoja');
    h.querySelector('.hoja-caja').focus();
  }
  function valor(campo) {
    if (campo.getAttribute('data-tipo') === 'botones') {
      var r = campo.querySelector('input:checked');
      return r ? r.value : '';
    }
    return campo.querySelector('input, select, textarea').value.replace(/^\\s+|\\s+$/g, '');
  }
  function marcar(campo, mal) {
    campo.className = campo.className.replace(/ mal\\b/g, '') + (mal ? ' mal' : '');
    var c = campo.querySelector('input:not([type=radio]):not(.fm-nota), select, textarea');
    if (c) c.setAttribute('aria-invalid', mal ? 'true' : 'false');
  }
  // "Cuéntanos más" sale cuando ya se eligió una opción
  function comentario(campo) {
    var n = campo.querySelector('.fm-com');
    if (n) n.hidden = !valor(campo);
  }
  var hojas = d.querySelectorAll('.hoja');
  for (var i = 0; i < hojas.length; i++) (function (h) {
    var f = h.querySelector('form[data-wa]');
    if (f) {
      var sin = f.querySelector('.fm-sin-js'), con = f.querySelector('.fm-con-js');
      sin.parentNode.removeChild(sin);
      con.hidden = false;
      var elegibles = con.querySelectorAll('.fm-campo');
      for (var p = 0; p < elegibles.length; p++) if (elegibles[p].querySelector('.fm-com')) (function (campo) {
        campo.addEventListener('change', function () { comentario(campo); });
        comentario(campo);
      })(elegibles[p]);
    }
    var cierres = h.querySelectorAll('.hoja-velo, .hoja-x');
    for (var j = 0; j < cierres.length; j++) cierres[j].addEventListener('click', function (e) { e.preventDefault(); cerrar(); });
    var botones = d.querySelectorAll('a[href="#' + h.id + '"]');
    for (var k = 0; k < botones.length; k++) botones[k].addEventListener('click', function (e) { e.preventDefault(); abrir(h, this); });
    // "Mis premios" y el cumpleaños no tienen formulario a WhatsApp: solo abren y cierran (el cumpleaños se envía solo)
    if (f) f.addEventListener('submit', function (e) {
      e.preventDefault();
      var campos = f.querySelectorAll('.fm-campo'), lineas = [], primero = null;
      for (var m = 0; m < campos.length; m++) {
        var c = campos[m], v = valor(c), mal = !v && c.getAttribute('data-req') === '1';
        marcar(c, mal);
        if (mal && !primero) primero = c.querySelector('input, select, textarea');
        if (v) {
          var et = c.getAttribute('data-et'), nota = c.querySelector('.fm-nota'), mas = nota ? nota.value.replace(/^\\s+|\\s+$/g, '') : '';
          lineas.push({ pos: +c.getAttribute('data-pos'), txt: '\\u2022 *' + (/[?:]$/.test(et) ? et : et + ':') + '* ' + legible(c.getAttribute('data-tipo'), v) + (mas ? ' (' + mas + ')' : '') });
        }
      }
      if (primero) { primero.focus(); return; }
      lineas.sort(function (a, b) { return a.pos - b.pos; });
      var msg = '${ENCABEZADO_SOLICITUD}\\n*' + h.querySelector('.hoja-tit').textContent + '*\\n';
      for (var n = 0; n < lineas.length; n++) msg += '\\n' + lineas[n].txt;
      var a = d.createElement('a');
      a.href = 'https://wa.me/' + f.getAttribute('data-wa') + '?text=' + encodeURIComponent(msg);
      a.target = '_blank'; a.rel = 'noopener';
      d.body.appendChild(a); a.click(); d.body.removeChild(a);
      f.reset();
      for (var q = 0; q < campos.length; q++) { marcar(campos[q], false); comentario(campos[q]); }
      cerrar();
    });
  })(hojas[i]);
  d.addEventListener('keydown', function (e) {
    if (!abierta) return;
    if (e.key === 'Escape' || e.keyCode === 27) return cerrar();
    if (e.key !== 'Tab') return;
    // El foco no se sale de la hoja mientras está abierta
    var foco = abierta.querySelectorAll('.hoja-x, .pr-guardar:not([hidden]), input:not([type=hidden]), select, textarea, label a, button');
    var ini = foco[0], fin = foco[foco.length - 1];
    if (e.shiftKey && (d.activeElement === ini || d.activeElement === abierta.querySelector('.hoja-caja'))) { e.preventDefault(); fin.focus(); }
    else if (!e.shiftKey && d.activeElement === fin) { e.preventDefault(); ini.focus(); }
  });
  // Si alguien llega con el enlace directo (#solicitud-5), se abre la versión completa
  var inicial = location.hash && d.getElementById(location.hash.slice(1));
  if (inicial && inicial.classList.contains('hoja')) abrir(inicial, null);
})();
</script>`;

// Mis premios (B25b): el celular crea un código al azar la primera vez que se abre "Mis premios" y lo guarda
// (localStorage, sin datos de la persona). Con él pide sus sellos a /premios/<id>/<código> y los pinta.
// ES5 y XMLHttpRequest para celulares viejos. Si algo falla, la tarjeta y la hoja siguen igual, sin sellos.
const ALFABETO_CODIGO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // igual que en servidor/premios.js
const SCRIPT_PREMIOS = `<script>
(function () {
  var d = document, h = d.getElementById('premios');
  if (!h || !d.querySelector || !h.classList || !window.XMLHttpRequest) return;
  var cr0 = window.crypto || window.msCrypto;
  if (cr0 && cr0.getRandomValues) d.documentElement.classList.add('pr-ok');
  var ALF = '${ALFABETO_CODIGO}', LARGO = 6;
  var id = h.getAttribute('data-id'), meta = +h.getAttribute('data-meta'), llave = 'fides-premios:' + id;
  var avance = h.querySelector('[data-avance]'), inicioAvance = avance.innerHTML;
  var det = d.querySelector('.mp .det'), inicioDet = det ? det.innerHTML : '';
  function leer() {
    try { var c = window.localStorage.getItem(llave); return c && /^[${ALFABETO_CODIGO}]{6}$/.test(c) ? c : ''; } catch (e) { return ''; }
  }
  // Azar del sistema, sin sesgo: se descartan los bytes de 248 en adelante (248 = 8 × 31). Sin crypto no hay código.
  function crear() {
    var cr = window.crypto || window.msCrypto, c = '', n, i, tope = 256 - 256 % ALF.length;
    if (!cr || !cr.getRandomValues || !window.Uint8Array) return '';
    while (c.length < LARGO) {
      n = cr.getRandomValues(new Uint8Array(16));
      for (i = 0; i < n.length && c.length < LARGO; i++) if (n[i] < tope) c += ALF.charAt(n[i] % ALF.length);
    }
    try { window.localStorage.setItem(llave, c); } catch (e) {}
    return c;
  }
  var codigo = leer(), recuperada = false;
  // B36: el enlace guardado en WhatsApp (o enviado desde la caja) trae el código: #premios-K7QXRM
  var enHash = /^#premios-([0-9a-z]{6})$/i.exec(location.hash || '');
  enHash = enHash && enHash[1].toUpperCase();
  if (enHash && /^[${ALFABETO_CODIGO}]{6}$/.test(enHash)) {
    codigo = enHash; recuperada = true;
    try { window.localStorage.setItem(llave, codigo); } catch (e) {}
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
  }
  function marcar(lista, s) {
    for (var i = 0; i < lista.length; i++) lista[i].classList[i < s ? 'add' : 'remove']('si');
  }
  function pintar(s) {
    marcar(h.querySelectorAll('.pr-sello:not(.pr-final)'), s);
    marcar(d.querySelectorAll('.mp-pts i'), s);
    var lleno = s >= meta;
    h.classList[lleno ? 'add' : 'remove']('pr-lleno');
    avance.innerHTML = lleno ? '¡Completaste tu tarjeta!' : s ? 'Llevas <em>' + s + ' de ' + meta + '</em>' : inicioAvance;
    if (det) det.innerHTML = lleno ? 'Reclama tu obsequio en caja' : s ? 'Llevas ' + s + ' de ' + meta + ' sellos' : inicioDet;
  }
  function consultar() {
    if (!codigo) return;
    var x = new XMLHttpRequest();
    x.open('GET', '/premios/' + id + '/' + codigo, true);
    x.timeout = 6000;
    x.onload = function () {
      if (x.status !== 200) return;
      try { var r = JSON.parse(x.responseText); if (typeof r.sellos === 'number') pintar(r.sellos); } catch (e) {}
    };
    x.send();
  }
  function mostrar() {
    if (!codigo) codigo = crear();
    if (!codigo) return; // celular sin azar seguro: se queda el aviso de .pr-sin-js
    var caja = h.querySelector('.pr-codigo');
    var bonito = codigo.slice(0, 3) + ' ' + codigo.slice(3);
    caja.querySelector('[data-codigo]').textContent = bonito;
    if (recuperada) caja.querySelector('.pr-ayuda').textContent = 'Tarjeta recuperada en este celular';
    caja.hidden = false;
    // Guardar en WhatsApp: sin número, WhatsApp deja elegir el chat y el cliente se lo manda a sí mismo («Tú»).
    // No va al negocio, para no llenarle el WhatsApp de códigos.
    var g = h.querySelector('.pr-guardar');
    var url = location.protocol + '//' + location.host + location.pathname + '#premios-' + codigo;
    var msg = 'Mi tarjeta de premios de ' + h.querySelector('.pr-sub').textContent + ' (código ' + bonito + '). ' +
      'Si cambio de celular, la recupero con este enlace: ' + url;
    g.href = 'https://wa.me/?text=' + encodeURIComponent(msg);
    g.hidden = false;
    h.querySelector('.pr-guardar-ayuda').hidden = false;
  }
  var botones = d.querySelectorAll('a[href="#premios"]');
  for (var i = 0; i < botones.length; i++) botones[i].addEventListener('click', function () { mostrar(); consultar(); });
  if (location.hash === '#premios') mostrar();
  // Con el enlace de recuperación, la hoja se abre sola (como si tocara "Mis premios")
  if (recuperada && botones[0]) botones[0].click();
  else consultar();
})();
</script>`;

// Hojas que suben desde abajo: los formularios a WhatsApp y "Mis premios". SCRIPT_FORMULARIO abre y cierra todas.
function htmlFormularios(n) {
  const hojas = n.botones.filter((b) => b.formulario).map(htmlFormulario);
  if (n.premios) hojas.push(htmlPremiosHoja(n));
  if (n.cumple) hojas.push(htmlCumpleHoja(n));
  if (n.pago) hojas.push(htmlPagoHoja(n));
  if (!hojas.length) return '';
  return hojas.join('\n') + '\n' + SCRIPT_FORMULARIO + (n.premios ? '\n' + SCRIPT_PREMIOS : '') + (n.pago ? '\n' + SCRIPT_PAGOS : '');
}

function htmlRedes(redes, id) {
  if (!redes.length) return '';
  const enlaces = redes
    .map((r) => `<a href="${esc(enlace(id, r.clave, r.url))}" rel="noopener" aria-label="${r.nombre}">${svgIcono(r.clave)}</a>`)
    .join('\n      ');
  return `<nav class="redes" aria-label="Redes sociales">\n      ${enlaces}\n    </nav>`;
}

function htmlLogo(n) {
  if (!n.logo) {
    return `<div class="logo inicial${n.formaLogo === 'cuadrado' ? ' cuadrada' : ''}" aria-hidden="true">${esc([...n.nombre][0].toUpperCase())}</div>`;
  }
  const medidas = n.logo.w ? ` width="${n.logo.w}" height="${n.logo.h}" style="width:${n.logo.w}px"` : '';
  const clases = { blanco: 'placa fondo-blanco', oscuro: 'placa fondo-oscuro', color: 'placa', sin: 'sin', tal: 'tal' }[n.fondoLogo] + (n.formaLogo === 'cuadrado' ? ' cuadrada' : '');
  // --k: cuánto del medallón puede ocupar el logo sin que el círculo le corte nada (escalaLogo)
  const k = n.fondoLogo === 'blanco' ? n.logo.escalaSobreBlanco ?? n.logo.escala : n.logo.escala;
  const estilos = [n.fondoLogo === 'color' && `background:${n.colorPlaca}`, k && `--k:${k}`].filter(Boolean);
  const estilo = estilos.length ? ` style="${estilos.join(';')}"` : '';
  return (
    `<div class="logo ${clases}"${estilo}>` +
    `<img src="${esc(n.logo.src)}" alt="Logo de ${esc(n.nombre)}"${medidas} decoding="async" fetchpriority="high">` +
    `</div>`
  );
}

// Los colores claros llevan íconos más oscuros para que se lean sobre el papel
const colorIcono = (hex) => (textoSobre(hex) === TEXTO_OSCURO ? oscurecer(hex, 0.5) : hex);

// Etiquetas de la vista previa que necesitan la dirección completa del sitio. Sin SITIO_URL se omiten (pruebas locales).
// Se prefiere la portada: tiene la proporción que usan WhatsApp y Facebook. Los SVG no sirven: esas apps no los muestran.
function metaEnlaces(n) {
  const base = urlSegura(SITIO_URL)?.replace(/\/+$/, '');
  if (!base) return '';
  const absoluta = (src) => (src.startsWith('../') ? `${base}/${src.slice(3)}` : src);
  const imagen = n.portada?.src ?? (n.logo && !/\.svg(\?|$)/i.test(n.logo.src) ? n.logo.src : '');
  const etiquetas = [`<meta property="og:url" content="${esc(`${base}/${n.id}/`)}">`];
  if (imagen) etiquetas.push(`<meta property="og:image" content="${esc(absoluta(imagen))}">`);
  if (n.portada) etiquetas.push('<meta property="og:image:width" content="900">', '<meta property="og:image:height" content="500">');
  etiquetas.push(`<meta name="twitter:card" content="${n.portada ? 'summary_large_image' : 'summary'}">`);
  return etiquetas.join('\n');
}

function htmlPagina(plantilla, n) {
  // El slogan va fuera del h1: así el encabezado se lee solo con el nombre del negocio
  const sloganHtml = n.slogan ? `<p class="slogan">${esc(n.slogan)}</p>` : '';
  const apilada = n.logo && n.logo.w && n.logo.w / n.logo.h > 2.2 ? ' apilada' : '';
  let pie = '';
  if (PIE_TEXTO) {
    const url = urlSegura(PIE_URL);
    pie = `<p class="pie">${url ? `<a href="${esc(url)}" rel="noopener">${esc(PIE_TEXTO)}</a>` : esc(PIE_TEXTO)}</p>`;
  }
  return plantilla
    .replaceAll('{{TITULO}}', esc(n.nombre))
    .replaceAll('{{DESCRIPCION}}', esc(n.slogan || `Contacto y enlaces de ${n.nombre}.`))
    .replaceAll('{{META_ENLACES}}', metaEnlaces(n))
    .replaceAll('{{COLOR}}', n.color)
    .replaceAll('{{COLOR_TEXTO}}', textoSobre(n.color))
    .replaceAll('{{COLOR_ICONO}}', colorIcono(n.color))
    .replaceAll('{{COLOR_ACENTO}}', n.acento)
    .replaceAll('{{COLOR_ACENTO_TEXTO}}', n.acentoTexto)
    .replaceAll('{{COLOR_TINTA}}', n.tinta)
    .replaceAll('{{COLOR_GRIS}}', n.gris)
    .replaceAll('{{COLOR_TINTE}}', n.tinte)
    .replaceAll('{{COLOR_ICONO_MOSAICO}}', n.iconoMosaico)
    .replaceAll('{{COLOR_SOMBRA}}', n.sombra)
    .replaceAll('{{COLOR_LIENZO}}', n.lienzoSuave)
    .replaceAll('{{COLOR_LIENZO_TRAZO}}', n.lienzoTrazo)
    .replaceAll('{{TOLDO_CLASE}}', (n.portada ? ' con-portada' : '') + (n.resena ? '' : ' sin-resena'))
    .replaceAll('{{PORTADA_HTML}}', n.portada ? `<img class="portada" src="${esc(n.portada.src)}" alt="" width="900" height="500" decoding="async">` : '')
    .replaceAll('{{WIFI_HTML}}', htmlWifi(n.wifi))
    .replaceAll('{{CAB_CLASE}}', apilada + (n.nombreEnLogo ? ' nombre-en-logo' : ''))
    .replaceAll('{{NOMBRE}}', `<span class="nom-txt">${esc(n.nombre)}</span>`)
    .replaceAll('{{LOGO_HTML}}', htmlLogo(n))
    .replaceAll('{{SLOGAN_HTML}}', sloganHtml)
    .replaceAll('{{TITULAR}}', esc(n.titular))
    .replaceAll('{{RESENA_HTML}}', htmlResena(n))
    .replaceAll('{{PREMIOS_HTML}}', htmlPremiosPieza(n))
    .replaceAll('{{N_BOTONES}}', String(mosaico(n).length))
    .replaceAll('{{BOTONES}}', htmlBotones(mosaico(n), n.id))
    .replaceAll('{{WA_FLOTANTE_HTML}}', htmlWhatsappFlotante(n))
    .replaceAll('{{BASE_CLASE}}', n.whatsapp && n.botones.some((b) => b.clave === 'whatsapp') ? ' con-wa' : '')
    .replaceAll('{{REDES_HTML}}', htmlRedes(n.redes, n.id))
    .replaceAll('{{PIE_HTML}}', pie + LEGAL_HTML)
    .replaceAll('{{LIENZO_CLASE}}', n.lienzo ? `lz lz-${n.lienzo}` : '')
    .replaceAll('{{FORMULARIOS_HTML}}', htmlFormularios(n));
}


const paginaSimple = (titulo, texto) => `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(titulo)}</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;text-align:center;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f6f6f4;color:#16181a}
h1{font-size:1.4rem;margin:0 0 8px}p{margin:0;color:#5d6368;line-height:1.5}</style></head>
<body><main><h1>${esc(titulo)}</h1><p>${esc(texto)}</p></main></body></html>`;

// ---------- Programa principal ----------
console.log('Leyendo la hoja…');
const hoja = await leerCSV();
const hojaPruebas = await leerPruebas();

// Convierte una pestaña en filas { columna: valor }, con su número de fila en la hoja
async function filasDe(fuente, pestana) {
  const todas = parsearCSV(fuente.texto);
  const iEncabezados = todas.findIndex((f) => !filaVacia(f));
  if (iEncabezados < 0) fallar(`La pestaña "${pestana}" está vacía.`);
  const encabezados = todas[iEncabezados].map(normalizar);
  for (const obligatoria of ['id', 'estado', 'nombre']) {
    if (!encabezados.includes(obligatoria)) fallar(`Falta la columna "${obligatoria}" en la pestaña "${pestana}". Revisa los encabezados de la fila 1.`);
  }
  const hayFilas = todas.slice(iEncabezados + 1).some((f) => !filaVacia(f));
  if (hayFilas && fuente.xlsx) await aplicarVinculos(todas, iEncabezados, fuente.xlsx, pestana);
  return todas
    .map((celdas, i) => ({ celdas, num: i + 1 }))
    .filter(({ celdas }, i) => i > iEncabezados && !filaVacia(celdas))
    .map(({ celdas, num }) => ({ num, fila: Object.fromEntries(encabezados.map((h, j) => [h, celdas[j] ?? ''])) }));
}
const filasNegocios = await filasDe(hoja, PESTANAS.negocios);
if (!filasNegocios.length) fallar('La hoja está vacía o solo tiene los encabezados.');
const filasPruebas = hojaPruebas ? await filasDe(hojaPruebas, PESTANAS.pruebas) : [];

const plantillas = {};
for (const [estilo, archivo] of Object.entries(PLANTILLAS)) plantillas[estilo] = await readFile(archivo, 'utf8');
if (!SITIO_URL && process.env.GITHUB_ACTIONS) avisar('Falta la variable SITIO_URL en GitHub (Settings → Variables). La vista previa al compartir no llevará imagen.');
else if (!SITIO_URL) console.log('  · Sin SITIO_URL: la vista previa al compartir no lleva imagen en esta construcción.');
else if (!urlSegura(SITIO_URL)) avisar(`La variable SITIO_URL ("${SITIO_URL}") no es una dirección válida. La vista previa al compartir no llevará imagen.`);
await rm(SALIDA, { recursive: true, force: true });
await mkdir(SALIDA, { recursive: true });

// Tipografías: se publican junto al sitio (sin pedirlas a Google en cada visita)
const FUENTES = {
  'unbounded-800.woff2': '@fontsource/unbounded/files/unbounded-latin-800-normal.woff2',
  'inter-400.woff2': '@fontsource/inter/files/inter-latin-400-normal.woff2',
  'figtree-500.woff2': '@fontsource/figtree/files/figtree-latin-500-normal.woff2',
  'figtree-700.woff2': '@fontsource/figtree/files/figtree-latin-700-normal.woff2',
  'inter-600.woff2': '@fontsource/inter/files/inter-latin-600-normal.woff2',
};
await mkdir(`${SALIDA}/fonts`, { recursive: true });
for (const [destino, origen] of Object.entries(FUENTES)) {
  if (existsSync(`node_modules/${origen}`)) await copyFile(`node_modules/${origen}`, `${SALIDA}/fonts/${destino}`);
  else avisar(`No encontré la tipografía ${destino}. Se usará la letra del sistema. Ejecuta "npm install".`);
}

const negocios = [];
const vistos = new Set();
let pausados = 0;
const pausadosLista = [];

// Primero los negocios en producción: si un id se repite en las pruebas, gana el de producción, aunque su fila tenga errores
const idsProduccion = new Set(filasNegocios.map(({ fila }) => (fila.id ?? '').trim().toLowerCase()).filter(Boolean));
for (const { fila, num, prueba } of [...filasNegocios, ...filasPruebas.map((f) => ({ ...f, prueba: true }))]) {
  const donde = prueba ? `${num} de ${PESTANAS.pruebas}` : num;
  const idFila = (fila.id ?? '').trim().toLowerCase();
  if (idFila && (vistos.has(idFila) || (prueba && idsProduccion.has(idFila)))) {
    avisar(`Fila ${donde}: el id "${idFila}" está repetido. Se usa solo la primera fila${prueba ? ' (manda la pestaña Negocios)' : ''}.`);
    continue;
  }
  if (prueba && /^\d+$/.test(idFila)) {
    avisar(`Fila ${donde}: los ids con solo números son para negocios vendidos (los QR impresos). Usa un nombre, como demo-${idFila}. Se omite.`);
    continue;
  }
  const n = await prepararNegocio(fila, donde);
  if (!n) continue;
  n.prueba = !!prueba;
  vistos.add(n.id);
  if (n.pausado) {
    pausados++;
    pausadosLista.push(n);
    continue;
  }
  negocios.push(n);
}

if (!negocios.some((n) => !n.prueba)) {
  fallar('No hay ningún negocio activo con datos válidos. No se publica nada para no borrar el sitio actual.');
}

// Revisar que los alias no choquen con ids ni entre sí
const nombresUsados = new Set(vistos);
for (const n of negocios) {
  if (n.alias) {
    if (nombresUsados.has(n.alias)) {
      avisar(`El alias "${n.alias}" del negocio ${n.id} ya está en uso. Se ignora.`);
      n.alias = '';
    } else nombresUsados.add(n.alias);
  }
}
// El alias de un negocio pausado solo se usa si nadie más lo tiene
for (const n of pausadosLista) {
  if (n.alias && !nombresUsados.has(n.alias)) nombresUsados.add(n.alias);
  else n.alias = '';
}

// QR asignados (B50): cada número abre la tarjeta del negocio que lo tiene. Un id o un alias con ese número manda,
// y entre dos negocios gana el activo y después el de la pestaña Negocios.
const qrAsignados = {};
for (const n of [...negocios, ...pausadosLista]) {
  n.qrs = n.qrs.filter((q) => {
    if (q === n.id || q === n.alias) return false; // ya abre esa dirección
    if (nombresUsados.has(q)) {
      avisar(`El QR ${q} del negocio ${n.id} ya lo usa ${qrAsignados[q] ?? 'otro negocio'}. Se ignora.`);
      return false;
    }
    nombresUsados.add(q);
    qrAsignados[q] = n.id;
    return true;
  });
}

const ITERACIONES_PANEL = 10000; // pocas, porque Cloudflare gratis da 10 ms por visita al panel
// Negocios cuyo panel o caja se puede abrir hoy (servidor/acceso.js). Va en cada publicación: lo que no esté aquí no abre,
// aunque Cloudflare guarde la copia vieja de su archivo.
// qr: a qué negocio se le cuenta cada número impreso. numeros: los que abren algo hoy (functions/_middleware.js).
const accesos = { panel: [], caja: [], qr: qrAsignados, numeros: [...nombresUsados].filter((x) => /^\d+$/.test(x)) };
let paneles = 0;
let cajas = 0;
for (const n of negocios) {
  const html = htmlPagina(plantillas[n.estilo], n);
  for (const carpeta of [n.id, n.alias, ...n.qrs].filter(Boolean)) {
    await mkdir(`${SALIDA}/${carpeta}`, { recursive: true });
    await writeFile(`${SALIDA}/${carpeta}/index.html`, html);
  }
  // Mapa de enlaces que usa el contador (/ir/<id>/<botón>): solo los https que el robot ya validó
  if (contadorListo()) {
    const mapa = {};
    for (const b of [n.resena, ...n.botones].filter(Boolean)) if (/^https:\/\//.test(b.url)) mapa[b.clave] = b.url;
    for (const r of n.redes) mapa[r.clave] = r.url;
    await writeFile(`${SALIDA}/${n.id}/enlaces.json`, JSON.stringify(mapa));
  }
  // Panel de resultados (/panel/<id>?k=<clave>): solo se guarda la huella de la clave, nunca la clave
  if (n.clavePanel) {
    const nombres = { resenas: 'Calificar en Google' };
    for (const b of n.botones) nombres[b.clave] = b.clave === 'whatsapp' && !/whatsapp/i.test(b.texto) ? `${b.texto} (WhatsApp)` : b.texto;
    for (const r of n.redes) nombres[r.clave] = r.nombre;
    const sal = `fides-panel:${n.id}`;
    const huellaClave = pbkdf2Sync(n.clavePanel, sal, ITERACIONES_PANEL, 32, 'sha256').toString('hex');
    await writeFile(
      `${SALIDA}/${n.id}/panel.json`,
      JSON.stringify({ nombre: n.nombre, alias: n.alias, marca: n.color, tinta: n.tinta, gris: n.gris, tinte: n.tinte, sal, iteraciones: ITERACIONES_PANEL, huella: huellaClave, botones: nombres, desde: n.contarDesde || null, premios: n.premios ? { meta: n.premios.meta, tipo: n.premios.tipo } : null, cumple: n.cumple ? { premio: n.cumple.premio, condiciones: n.cumple.condiciones } : null })
    );
    paneles++;
    accesos.panel.push(n.id);
  }
  // Página de caja (/caja/<id>?k=<clave_caja>, B25c): reglas del programa y huella de la clave, nunca la clave
  // Con cumpleaños (B38) también: la lista del mes se maneja en la caja. Sin Mis premios, meta y tipo van en null.
  if (n.claveCaja && (n.premios || n.cumple)) {
    const p = n.premios ?? {};
    const sal = `fides-caja:${n.id}`;
    const huellaClave = pbkdf2Sync(n.claveCaja, sal, ITERACIONES_PANEL, 32, 'sha256').toString('hex');
    await writeFile(
      `${SALIDA}/${n.id}/caja.json`,
      JSON.stringify({
        nombre: n.nombre, alias: n.alias, marca: n.color, premio: p.premio ?? '', tipo: p.tipo ?? null, meta: p.meta ?? null, valorSello: p.valorSello ?? null, vigencia: p.vigencia ?? '',
        cumple: n.cumple ? { premio: n.cumple.premio, condiciones: n.cumple.condiciones } : null, sal, iteraciones: ITERACIONES_PANEL, huella: huellaClave,
      })
    );
    cajas++;
    accesos.caja.push(n.id);
  }
  console.log(`  ✔ ${n.id}${n.alias ? ' / ' + n.alias : ''}${n.qrs.length ? ' / QR ' + n.qrs.join(', ') : ''} — ${n.nombre} (${n.botones.length + (n.resena ? 1 : 0)} botones${n.estilo === 'premium' ? ', premium' : ''})`);
}

await writeFile(`${SALIDA}/index.html`, paginaSimple('Tarjeta digital', 'Escanea la tarjeta de un negocio para ver su página.'));
// Negocios pausados (B42): si su carpeta quedara vacía, Cloudflare seguiría mostrando la copia vieja de la tarjeta
// en las direcciones ya visitadas. Esta página la reemplaza y le dice al cliente que no está disponible.
const RESERVADOS = ['logos', 'fonts', 'ir', 'panel', 'caja', 'premios', 'cumple'];
for (const n of pausadosLista) {
  const html = paginaSimple('Página no disponible', `${n.nombre ? `La página de ${n.nombre}` : 'Esta página'} no está disponible en este momento.`);
  for (const carpeta of [n.id, n.alias, ...n.qrs].filter((c) => c && !RESERVADOS.includes(c))) {
    await mkdir(`${SALIDA}/${carpeta}`, { recursive: true });
    await writeFile(`${SALIDA}/${carpeta}/index.html`, html);
  }
}
await limpiarFotosDrive();
await writeFile(`${SALIDA}/accesos.json`, JSON.stringify(accesos));
await writeFile(`${SALIDA}/404.html`, paginaSimple('Esta tarjeta no está disponible', 'Pídele al negocio que la revise o intenta de nuevo más tarde.'));
await writeFile(`${SALIDA}/robots.txt`, 'User-agent: *\nDisallow: /\n');
if (CONTADOR_URL && !contadorListo()) console.log(`⚠ CONTADOR_URL "${CONTADOR_URL}" no es una dirección https válida. Los botones van directo y no se cuentan.`);
// En Cloudflare, el contador solo corre en las páginas: fuentes, logos y mapas de enlaces se sirven sin gastar cupo.
// Va siempre, porque las visitas se cuentan aunque no haya CONTADOR_URL.
await writeFile(`${SALIDA}/_routes.json`, JSON.stringify({ version: 1, include: ['/*'], exclude: ['/fonts/*', '/logos/*', '/*/enlaces.json', '/robots.txt', '/404.html'] }));
if (contadorListo()) console.log(`  · Contador activo: los botones pasan por ${CONTADOR_URL}/ir/…`);
if (paneles) console.log(`  · Panel de resultados para ${paneles} negocio(s): /panel/<id>?k=<clave_panel>`);
if (cajas) console.log(`  · Caja de los empleados (Mis premios o cumpleaños) en ${cajas} negocio(s): /caja/<id>?k=<clave_caja>`);

const nPruebas = negocios.filter((n) => n.prueba).length;
console.log(`\nListo: ${negocios.length} páginas creadas${nPruebas ? ` (${nPruebas} de prueba)` : ''}, ${pausados} pausadas, ${advertencias.length} advertencias.`);
