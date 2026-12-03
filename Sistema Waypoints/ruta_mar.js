// ruta_mar.js · rutas por agua que evitan la tierra
// Usa la máscara de mar (mar_mascara.js) y la salida precalculada de cada puerto (salidas_puerto.js).
// Cálculo: A* sobre una rejilla de ~1 km y suavizado por línea de visión.

import { MASCARA } from "./mar_mascara.js";
import { SALIDAS } from "./salidas_puerto.js";

const { lon0: LON0, lat0: LAT0, d: D, nx: NX, ny: NY, latRef: LAT_REF } = MASCARA;
const M = 111320; // metros por grado de latitud
const MY = D * M; // metros por celda (norte-sur)
const MX = D * M * Math.cos((LAT_REF * Math.PI) / 180); // metros por celda (este-oeste) a la latitud de referencia
const DIAG = Math.hypot(MX, MY);

// ---------- máscara ----------
function decodificar(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(NX * NY);
  let i = 0;
  let pos = 0;
  while (i < bin.length) {
    const v = bin.charCodeAt(i++);
    let n = 0;
    let shift = 0;
    let byte;
    do {
      byte = bin.charCodeAt(i++);
      n |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);
    out.fill(v, pos, pos + n);
    pos += n;
  }
  return out;
}
const MAR = decodificar(MASCARA.rle); // 0 tierra · 1 agua cerca de costa · 2 agua segura

const fila = (lat) => Math.floor((lat - LAT0) / D);
const col = (lon) => Math.floor((lon - LON0) / D);
const dentro = (r, c) => r >= 0 && r < NY && c >= 0 && c < NX;
const valor = (r, c) => (dentro(r, c) ? MAR[r * NX + c] : 0);
const latDe = (r) => LAT0 + (r + 0.5) * D;
const lonDe = (c) => LON0 + (c + 0.5) * D;

function distM(a, b) {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLon = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Celda de agua segura más cercana (búsqueda por anillos).
function celdaSegura(lat, lon, rmax = 120) {
  const r0 = fila(lat);
  const c0 = col(lon);
  if (valor(r0, c0) === 2) return [r0, c0];
  let mejor = null;
  let mejorD = Infinity;
  for (let k = 1; k <= rmax; k++) {
    if (mejor && k * Math.min(MX, MY) > mejorD) break;
    for (let dr = -k; dr <= k; dr++) {
      const borde = Math.abs(dr) === k;
      for (let dc = -k; dc <= k; dc += borde ? 1 : 2 * k) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (valor(r, c) !== 2) continue;
        const d = Math.hypot(dr * MY, dc * MX);
        if (d < mejorD) {
          mejorD = d;
          mejor = [r, c];
        }
      }
    }
  }
  return mejor;
}

// Celda de agua (segura o no) más cercana. Se usa para empezar/terminar la ruta: así el tramo inicial
// es corto y no salta por encima de un cabo hasta una celda "segura" que quede al otro lado.
function celdaAgua(lat, lon, rmax = 30) {
  const r0 = fila(lat);
  const c0 = col(lon);
  if (valor(r0, c0) > 0) return [r0, c0];
  let mejor = null;
  let mejorD = Infinity;
  for (let k = 1; k <= rmax; k++) {
    if (mejor && k * Math.min(MX, MY) > mejorD) break;
    for (let dr = -k; dr <= k; dr++) {
      const borde = Math.abs(dr) === k;
      for (let dc = -k; dc <= k; dc += borde ? 1 : 2 * k) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (valor(r, c) === 0) continue;
        const d = Math.hypot(dr * MY, dc * MX);
        if (d < mejorD) {
          mejorD = d;
          mejor = [r, c];
        }
      }
    }
  }
  return mejor;
}

// ---------- A* ----------
const G = new Float32Array(NX * NY);
const PADRE = new Int32Array(NX * NY);
const VISTO = new Uint16Array(NX * NY);
const CERRADO = new Uint16Array(NX * NY);
let corrida = 0;

class Monton {
  constructor() {
    this.f = [];
    this.i = [];
  }
  get size() {
    return this.i.length;
  }
  clear() {
    this.f.length = 0;
    this.i.length = 0;
  }
  push(f, i) {
    const F = this.f;
    const I = this.i;
    let k = I.length;
    F.push(f);
    I.push(i);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (F[p] <= f) break;
      F[k] = F[p];
      I[k] = I[p];
      k = p;
    }
    F[k] = f;
    I[k] = i;
  }
  pop() {
    const F = this.f;
    const I = this.i;
    const top = I[0];
    const f = F.pop();
    const i = I.pop();
    const n = I.length;
    if (n > 0) {
      let k = 0;
      for (;;) {
        let h = 2 * k + 1;
        if (h >= n) break;
        if (h + 1 < n && F[h + 1] < F[h]) h++;
        if (F[h] >= f) break;
        F[k] = F[h];
        I[k] = I[h];
        k = h;
      }
      F[k] = f;
      I[k] = i;
    }
    return top;
  }
}
const MONTON = new Monton();

const VECINOS = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];

function aEstrella(r0, c0, r1, c1) {
  corrida = (corrida + 1) & 0xffff;
  if (corrida === 0) {
    VISTO.fill(0);
    CERRADO.fill(0);
    corrida = 1;
  }
  const s = r0 * NX + c0;
  const t = r1 * NX + c1;
  const h = (r, c) => Math.hypot((c - c1) * MX, (r - r1) * MY);
  MONTON.clear();
  G[s] = 0;
  VISTO[s] = corrida;
  PADRE[s] = -1;
  MONTON.push(h(r0, c0), s);
  while (MONTON.size) {
    const i = MONTON.pop();
    if (CERRADO[i] === corrida) continue;
    CERRADO[i] = corrida;
    if (i === t) break;
    const r = (i / NX) | 0;
    const c = i - r * NX;
    for (let k = 0; k < 8; k++) {
      const dr = VECINOS[k][0];
      const dc = VECINOS[k][1];
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= NY || nc < 0 || nc >= NX) continue;
      const ni = nr * NX + nc;
      const v = MAR[ni];
      if (v === 0) continue;
      if (dr !== 0 && dc !== 0 && (MAR[r * NX + nc] === 0 || MAR[nr * NX + c] === 0)) continue;
      const paso = (dr === 0 ? MX : dc === 0 ? MY : DIAG) * (v === 2 ? 1 : 4);
      const ng = G[i] + paso;
      if (VISTO[ni] !== corrida || ng < G[ni]) {
        VISTO[ni] = corrida;
        G[ni] = ng;
        PADRE[ni] = i;
        MONTON.push(ng + h(nr, nc), ni);
      }
    }
  }
  if (CERRADO[t] !== corrida) return null;
  const camino = [];
  for (let i = t; i !== -1; i = PADRE[i]) {
    const r = (i / NX) | 0;
    camino.push([r, i - r * NX]);
  }
  return camino.reverse();
}

// ---------- suavizado por línea de visión ----------
function lineaLibre(r0, c0, r1, c1, minimo) {
  const dr = Math.abs(r1 - r0);
  const dc = Math.abs(c1 - c0);
  const sr = r0 < r1 ? 1 : -1;
  const sc = c0 < c1 ? 1 : -1;
  let err = dc - dr;
  let r = r0;
  let c = c0;
  for (;;) {
    if (MAR[r * NX + c] < minimo) return false;
    if (r === r1 && c === c1) return true;
    const e2 = 2 * err;
    let nr = r;
    let nc = c;
    if (e2 > -dr) {
      err -= dr;
      nc += sc;
    }
    if (e2 < dc) {
      err += dc;
      nr += sr;
    }
    // paso en diagonal: no colarse entre dos celdas de tierra en esquina
    if (nr !== r && nc !== c && (MAR[r * NX + nc] < minimo || MAR[nr * NX + c] < minimo)) return false;
    r = nr;
    c = nc;
  }
}

function suavizar(camino) {
  const out = [camino[0]];
  const n = camino.length;
  let i = 0;
  while (i < n - 1) {
    let j = n - 1;
    for (; j > i + 1; j--) {
      const a = camino[i];
      const b = camino[j];
      const minimo = valor(a[0], a[1]) === 2 && valor(b[0], b[1]) === 2 ? 2 : 1;
      if (lineaLibre(a[0], a[1], b[0], b[1], minimo)) break;
    }
    out.push(camino[j]);
    i = j;
  }
  return out;
}

// Quita puntos consecutivos casi iguales (menos de 20 m), conservando siempre el primero y el último.
function limpiar(ruta) {
  const out = [ruta[0]];
  for (let k = 1; k < ruta.length - 1; k++) {
    if (distM(out[out.length - 1], ruta[k]) >= 20) out.push(ruta[k]);
  }
  out.push(ruta[ruta.length - 1]);
  return out;
}

// ---------- API ----------

/** Ruta por agua entre dos puntos {lat, lng}. Devuelve [[lat, lng], ...] o null si no hay ruta. */
export function rutaPorAgua(desde, hasta) {
  const a = celdaAgua(desde.lat, desde.lng) || celdaSegura(desde.lat, desde.lng);
  const b = celdaAgua(hasta.lat, hasta.lng) || celdaSegura(hasta.lat, hasta.lng);
  if (!a || !b) return null;
  const camino = aEstrella(a[0], a[1], b[0], b[1]);
  if (!camino) return null;
  const nodos = suavizar(camino).map(([r, c]) => [latDe(r), lonDe(c)]);
  return limpiar([[desde.lat, desde.lng], ...nodos, [hasta.lat, hasta.lng]]);
}

/**
 * Ruta de una unidad. Si está en su puerto de origen, primero sigue la salida precalculada del puerto
 * y después la ruta por mar. `origen` es la posición original de la unidad {lat, lng}.
 */
export function rutaUnidad(unitId, origen, desde, hasta) {
  let prefijo = [];
  let inicio = desde;
  const salida = SALIDAS[unitId];
  if (salida && origen && distM([desde.lat, desde.lng], [origen.lat, origen.lng]) < 200) {
    prefijo = [[desde.lat, desde.lng], ...salida.slice(1)];
    const fin = salida[salida.length - 1];
    inicio = { lat: fin[0], lng: fin[1] };
  }
  const mar = rutaPorAgua(inicio, hasta);
  if (!mar) return null;
  return prefijo.length ? limpiar([...prefijo, ...mar.slice(1)]) : mar;
}

export const MALLA = { NX, NY, D };
