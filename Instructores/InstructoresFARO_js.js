// ================= CONFIGURACIÓN (clave pública, la misma que usa FARO) =================
const SUPABASE_URL = "https://hweywmcokbqzpdptjbav.supabase.co";
const SUPABASE_KEY = "sb_publishable_l3HbGpw13AlCKQ2NUzqjOQ_VRKiIeuE";
// Periodo que se muestra: "1h" | "hoy" | "24h" | "7d" | "todo"
const RANGO = "24h";
// Cada cuántos segundos se refresca solo el resumen (el tiempo restante y las llegadas)
const REFRESCO_S = 5;
// Con ?demo en la dirección se muestran datos de ejemplo
const DEMO = new URLSearchParams(location.search).has("demo");
const PALETA = [
  "#e61919",
  "#3cb44b",
  "#4363d8",
  "#ff7919",
  "#fbff00",
  "#00ffea",
  "#911eb4",
  "#008080",
  "#9a6324",
  "#800000",
  "#808000",
  "#000075",
  "#e6beff",
  "#f032e6",
  "#469990",
  "#bfa600",
  "#483f7c",
  "#000000",
  "#ffffff",
];
const COLORES_UNIDAD = new Map();
let siguienteColorUnidad = 0;

// ================= LÓGICA (sin DOM) =================
const M_POR_MN = 1852;
const acotar = (x) => Math.min(1, Math.max(0, x));
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

function haversine(a, b) {
  const R = 6371008.8,
    r = Math.PI / 180;
  const dLa = (b[0] - a[0]) * r,
    dLo = (b[1] - a[1]) * r;
  const h =
    Math.sin(dLa / 2) ** 2 +
    Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function acumular(ruta) {
  const acum = [0];
  for (let i = 1; i < ruta.length; i++)
    acum.push(acum[i - 1] + haversine(ruta[i - 1], ruta[i]));
  return { ruta, acum, total: acum[acum.length - 1] };
}
// Punto de la ruta tras recorrer la fracción f (0..1) de su longitud.
function puntoEnRuta(e, f) {
  const s = e.total * f,
    a = e.acum;
  let lo = 0,
    hi = a.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const largo = a[lo + 1] - a[lo],
    g = largo > 0 ? (s - a[lo]) / largo : 0;
  const p = e.ruta[lo],
    q = e.ruta[lo + 1];
  return { pos: [p[0] + (q[0] - p[0]) * g, p[1] + (q[1] - p[1]) * g], seg: lo };
}

// Fila de la base de datos -> evento normalizado
function prepararEvento(r) {
  const e = { ...r };
  e.t = Date.parse(r.ts);
  let ruta = Array.isArray(r.ruta) && r.ruta.length >= 2 ? r.ruta : null;
  if (!ruta && r.from_lat != null && r.to_lat != null)
    ruta = [
      [r.from_lat, r.from_lon],
      [r.to_lat, r.to_lon],
    ];
  e.ruta = ruta;
  if (ruta) Object.assign(e, acumular(ruta));
  e.inicio = r.t0_ms != null ? Number(r.t0_ms) : e.t;
  e.dur = r.duracion_ms != null ? Number(r.duracion_ms) : null;
  return e;
}

function agruparPorUnidad(eventos) {
  const mapa = new Map();
  for (const e of eventos) {
    if (!mapa.has(e.unit_id))
      mapa.set(e.unit_id, {
        id: e.unit_id,
        nombre: e.unidad || e.unit_id,
        tipo: e.tipo,
        orig: null,
        eventos: [],
      });
    const u = mapa.get(e.unit_id);
    u.eventos.push(e);
    if (e.orig_lat != null && !u.orig) u.orig = [e.orig_lat, e.orig_lon];
  }
  const unidades = [...mapa.values()].sort((a, b) =>
    a.nombre.localeCompare(b.nombre, "es"),
  );
  unidades.forEach((u) => {
    if (!COLORES_UNIDAD.has(u.id)) {
      COLORES_UNIDAD.set(
        u.id,
        PALETA[siguienteColorUnidad % PALETA.length],
      );
      siguienteColorUnidad++;
    }
    u.color = COLORES_UNIDAD.get(u.id);
    u.eventos.sort((a, b) => a.t - b.t || (a.id ?? 0) - (b.id ?? 0));
    u.eventos.forEach((e, k) => {
      const p = u.eventos[k - 1];
      // un cambio de velocidad sin movimiento repite el tramo anterior: no cuenta como tramo nuevo
      e.repite = !!(
        p &&
        p.estado === e.estado &&
        p.t0_ms === e.t0_ms &&
        p.duracion_ms === e.duracion_ms
      );
    });
  });
  return unidades;
}

// Fin efectivo de un tramo de navegación: llegada o acción siguiente, lo que ocurra antes.
function finTramo(u, i) {
  const e = u.eventos[i];
  if (e.estado !== "navegando" || !e.ruta || !(e.dur > 0) || e.repite)
    return null;
  const llegada = e.inicio + e.dur,
    sig = u.eventos[i + 1];
  return {
    llegada,
    fin: sig ? Math.min(sig.t, llegada) : llegada,
    interrumpido: !!(sig && sig.t < llegada),
  };
}

function estadoEn(u, T) {
  let e = null;
  for (const x of u.eventos) {
    if (x.t <= T) e = x;
    else break;
  }
  return e;
}

// Estado de una unidad en el instante T (origen, navegando, parada o llegada)
function posicionEn(u, T) {
  const e = estadoEn(u, T);
  if (!e || e.estado === "origen" || !e.ruta) return { estado: "origen" };
  if (e.estado === "parada") return { estado: "parada" };
  const f = e.dur > 0 ? acotar((T - e.inicio) / e.dur) : 1;
  return {
    estado: f >= 1 ? "llegada" : "navegando",
    tiempoRestante: e.dur > 0 ? e.dur * (1 - f) : null,
  };
}

function estadisticas(u, ahora) {
  let dist = 0,
    tiempo = 0,
    primera = null,
    llegada = null;
  u.eventos.forEach((e, i) => {
    const s = finTramo(u, i);
    if (!s) return;
    dist += e.total * acotar((s.fin - e.inicio) / e.dur);
    tiempo += Math.max(0, s.fin - e.inicio);
    if (primera == null) primera = e.inicio;
    llegada = s.interrumpido ? null : s.llegada;
  });
  const p = posicionEn(u, ahora);
  return {
    dist,
    tiempo,
    primera,
    // la llegada solo se muestra cuando ya ha ocurrido
    llegada: llegada != null && llegada <= ahora ? llegada : null,
    actual: p.estado,
    tiempoRestante: p.tiempoRestante,
    acciones: u.eventos.filter((e) => !e.repite || e.evento === "velocidad")
      .length,
  };
}

const NOMBRES = {
  navegar_lobeira: "Navegar hacia Lobeira",
  navegar_sar: "Navegar hacia área SAR",
  reanudar: "Reanudar hacia Lobeira",
  velocidad: "Cambio de velocidad",
  parada: "Parada",
  origen: "Vuelta al origen",
  llegada: "Llegada a destino",
  orden: "Orden",
};
const fmtMn = (m) => {
  const v = m / M_POR_MN;
  return v.toFixed(v >= 10 ? 1 : 2) + " mn";
};
const fmtDur = (ms) => {
  const s = Math.round(ms / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

function nombreEvento(e) {
  if (e.evento === "navegar_sar")
    return (
      "Navegar hacia área SAR" + (e.sar_numero != null ? " " + e.sar_numero : "")
    );
  return NOMBRES[e.evento] || e.evento;
}
function detalleEvento(e) {
  const p = [];
  if (e.evento === "parada") {
    if (e.ruta) p.push("quedaban " + fmtMn(e.total));
  } else if (e.evento === "origen") {
    /* sin detalle */
  } else {
    if (e.ruta && e.estado === "navegando") p.push(fmtMn(e.total));
    if (e.velocidad) p.push("x" + e.velocidad);
    if (e.estado === "navegando" && e.dur)
      p.push(fmtDur(e.dur) + " de navegación");
  }
  return p.join(" · ");
}

// Cronología: acciones + llegadas (solo cuando ya han ocurrido y nadie interrumpió el tramo)
function construirCronologia(unidades, ahora) {
  const lista = [];
  unidades.forEach((u) =>
    u.eventos.forEach((e, i) => {
      if (e.repite && e.evento !== "velocidad") return;
      lista.push({ t: e.t, u, e, sint: false });
      const s = finTramo(u, i);
      if (s && !s.interrumpido && s.llegada <= ahora)
        lista.push({
          t: s.llegada,
          u,
          e: {
            evento: "llegada",
            estado: "llegada",
            ruta: null,
            unit_id: u.id,
            unidad: u.nombre,
          },
          sint: true,
        });
    }),
  );
  return lista.sort((a, b) => a.t - b.t);
}

// ================= DATOS DE EJEMPLO (?demo) =================
function generarDemo() {
  const base = Date.now() - 100 * 60000,
    filas = [];
  let id = 1;
  const U = {
    a: { id: "u01", nombre: "ES Salvamar Orion", tipo: "Salvamento", orig: [43.322, -1.93] },
    b: { id: "u05", nombre: "ES Salvamar Deneb", tipo: "Salvamento", orig: [43.4495, -3.821] },
    c: { id: "u28", nombre: "BS Mirach", tipo: "Buque", orig: [42.2346, -8.7361] },
  };
  const R1 = [[43.322, -1.93], [43.36, -2.2], [43.43, -2.9], [43.4412, -3.0672]];
  const R2 = [[43.4495, -3.821], [43.473, -3.78], [43.52, -3.6], [43.4412, -3.0672]];
  const R3 = [[42.2346, -8.7361], [42.2, -8.98], [42.88, -9.4], [43.79, -7.72], [43.52, -3.5], [43.4412, -3.0672]];
  const mk = (u, evento, estado, t, ruta, vel, dur, extra) => {
    const r = {
      id: id++,
      ts: new Date(t).toISOString(),
      unit_id: u.id,
      unidad: u.nombre,
      tipo: u.tipo,
      evento,
      estado,
      velocidad: vel,
      t0_ms: ruta ? t : null,
      duracion_ms: ruta ? dur : null,
      from_lat: ruta ? ruta[0][0] : null,
      from_lon: ruta ? ruta[0][1] : null,
      to_lat: ruta ? ruta[ruta.length - 1][0] : null,
      to_lon: ruta ? ruta[ruta.length - 1][1] : null,
      orig_lat: u.orig[0],
      orig_lon: u.orig[1],
      ruta,
      sar_id: null,
      sar_numero: null,
      ...extra,
    };
    r.distancia_m = ruta ? acumular(ruta).total : null;
    filas.push(r);
    return r;
  };
  const resto = (ruta, f) => {
    const e = acumular(ruta);
    const { pos, seg } = puntoEnRuta(e, f);
    return [pos, ...ruta.slice(seg + 1)];
  };
  const min = (n) => base + n * 60000;
  mk(U.a, "navegar_lobeira", "navegando", min(2), R1, 1, 30 * 60000);
  // Deneb: navega, x2 a los 10 min, para a los 15, reanuda a los 25
  mk(U.b, "navegar_lobeira", "navegando", min(5), R2, 1, 30 * 60000);
  const R2b = resto(R2, 10 / 30);
  mk(U.b, "velocidad", "navegando", min(15), R2b, 2, 10 * 60000);
  const R2c = resto(R2b, 0.5);
  mk(U.b, "parada", "parada", min(20), R2c, 2, 10 * 60000);
  const R2d = [R2c[0], ...R2.slice(-2)];
  mk(U.b, "reanudar", "navegando", min(25), R2d, 2, 30 * 60000);
  // Mirach: navega hacia un área SAR y vuelve al origen
  mk(U.c, "navegar_sar", "navegando", min(8), R3, 1, 30 * 60000, { sar_numero: 2 });
  mk(U.c, "origen", "origen", min(70), null, 1, null);
  return filas;
}

// ================= INTERFAZ =================
const $ = (id) => document.getElementById(id);
let TODOS = [],
  UNIDADES = [],
  CRON = [],
  filtroUnidad = "", // id de la unidad filtrada ("" = todas)
  activo = null, // clave del evento resaltado en la cronología
  sb = null,
  refrescoPendiente = false;

function mostrarAviso(txt) {
  const a = $("aviso");
  a.style.display = txt ? "block" : "none";
  a.innerHTML = esc(txt) + ' <button id="btnReint">Reintentar</button>';
  if (txt) $("btnReint").onclick = () => recargar();
}
const fmtHora = (t) => new Date(t).toLocaleTimeString("es-ES");
const fmtHoraCorta = (t) =>
  new Date(t).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
const fmtDia = (t) =>
  new Date(t).toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

function desdeISO() {
  if (RANGO === "todo") return null;
  if (RANGO === "hoy") {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }
  const ms = { "1h": 3600e3, "24h": 86400e3, "7d": 604800e3 }[RANGO] || 86400e3;
  return new Date(Date.now() - ms).toISOString();
}

async function cargarFilas(desde) {
  let todo = [],
    from = 0;
  const pag = 1000;
  for (;;) {
    let q = sb
      .from("historial")
      .select("*")
      .order("ts", { ascending: true })
      .range(from, from + pag - 1);
    if (desde) q = q.gte("ts", desde);
    const { data, error } = await q;
    if (error) throw error;
    todo = todo.concat(data);
    if (data.length < pag) break;
    from += pag;
  }
  return todo;
}

async function recargar() {
  try {
    mostrarAviso("");
    const filas = DEMO ? generarDemo() : await cargarFilas(desdeISO());
    TODOS = filas.map(prepararEvento).filter((e) => !isNaN(e.t));
    renderTodo();
  } catch (err) {
    mostrarAviso(
      "No se pudo leer el histórico: " +
        (err && err.message ? err.message : err) +
        (/relation|historial|404/i.test(String(err && err.message))
          ? " (¿se ejecutó faro_supabase_4.sql?)"
          : ""),
    );
  }
}

function renderTodo() {
  const ahora = Date.now();
  UNIDADES = agruparPorUnidad(TODOS);
  if (filtroUnidad && !UNIDADES.some((u) => u.id === filtroUnidad))
    filtroUnidad = "";
  const vis = filtroUnidad
    ? UNIDADES.filter((u) => u.id === filtroUnidad)
    : UNIDADES;
  CRON = construirCronologia(vis, ahora);
  const info = $("filtroInfo");
  const u = UNIDADES.find((x) => x.id === filtroUnidad);
  info.textContent = u
    ? "· solo " + u.nombre + " (clic en su fila para ver todas)"
    : "";
  renderResumen(vis, ahora);
  renderCronologia();
}

function renderResumen(vis, ahora) {
  const tb = document.querySelector("#resumen tbody");
  if (!vis.length) {
    tb.innerHTML =
      '<tr><td colspan="5" class="vacio">No hay movilizaciones.</td></tr>';
    return;
  }
  const txtEstado = {
    origen: "En origen",
    navegando: "Navegando",
    parada: "Parada",
    llegada: "En destino",
  };
  tb.innerHTML = vis
    .map((u) => {
      const s = estadisticas(u, ahora);
      const est =
        txtEstado[s.actual] +
        (s.actual === "navegando" && s.tiempoRestante != null
          ? `<div class="peq">quedan ${fmtDur(s.tiempoRestante)}</div>`
          : "");
      return `<tr class="fila ${filtroUnidad === u.id ? "sel" : ""}" data-u="${esc(u.id)}">
          <td><span class="dot" style="background:${u.color}"></span><b>${esc(u.nombre)}</b><div class="peq">${s.acciones} acciones · ${fmtDur(s.tiempo)} navegando</div></td>
          <td>${s.primera ? fmtHoraCorta(s.primera) : "—"}</td><td>${s.llegada ? fmtHoraCorta(s.llegada) : "—"}</td>
          <td>${est}</td></tr>`;
    })
    .join("");
  tb.querySelectorAll("tr.fila").forEach(
    (tr) =>
      (tr.onclick = () => {
        filtroUnidad = filtroUnidad === tr.dataset.u ? "" : tr.dataset.u;
        renderTodo();
      }),
  );
}

const claveEvento = (x) => x.t + "|" + x.u.id + "|" + x.e.evento;

function renderCronologia() {
  const c = $("crono");
  if (!CRON.length) {
    c.innerHTML =
      '<div class="vacio">Todavía no hay acciones registradas.</div>';
    return;
  }
  let dia = "",
    html = "";
  CRON.forEach((x, i) => {
    const d = fmtDia(x.t);
    if (d !== dia) {
      dia = d;
      html += `<div class="dia">${esc(d)}</div>`;
    }
    const det = x.sint ? "" : detalleEvento(x.e);
    const act = claveEvento(x) === activo ? " act" : "";
    html += `<div class="ev${x.sint ? " sint" : ""}${act}" data-i="${i}" style="--c:${x.u.color}">
          <div class="h">${fmtHora(x.t)}</div>
          <div><div class="t"><b>${esc(x.u.nombre)}</b> · ${esc(nombreEvento(x.e))}</div>${det ? `<div class="d">${esc(det)}</div>` : ""}</div></div>`;
  });
  c.innerHTML = html;
  c.querySelectorAll(".ev").forEach(
    (el) =>
      (el.onclick = () => {
        // clic para resaltar una acción (otro clic en la misma la quita)
        const clave = claveEvento(CRON[Number(el.dataset.i)]);
        activo = activo === clave ? null : clave;
        c.querySelectorAll(".ev.act").forEach((o) => o.classList.remove("act"));
        if (activo) el.classList.add("act");
      }),
  );
}

function programarRefresco() {
  if (refrescoPendiente) return;
  refrescoPendiente = true;
  setTimeout(() => {
    refrescoPendiente = false;
    renderTodo();
  }, 400);
}

// Las acciones nuevas aparecen solas, sin recargar la página
function conectarTiempoReal() {
  sb.channel("faro-historial")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "historial" },
      (p) => {
        const e = prepararEvento(p.new);
        if (!isNaN(e.t)) {
          TODOS.push(e);
          programarRefresco();
        }
      },
    )
    .subscribe();
}

function iniciar() {
  if (!DEMO) {
    if (!window.supabase) {
      mostrarAviso(
        "No se pudo cargar la librería de datos (¿sin conexión a internet?).",
      );
      return;
    }
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    conectarTiempoReal();
  }
  recargar();
  // actualiza "quedan X mn" y las llegadas con el paso del tiempo
  setInterval(() => {
    if (TODOS.length) renderTodo();
  }, REFRESCO_S * 250);
}

window.FARO_HIST = {
  prepararEvento,
  agruparPorUnidad,
  posicionEn,
  estadisticas,
  construirCronologia,
  generarDemo,
  puntoEnRuta,
  acumular,
};
iniciar();