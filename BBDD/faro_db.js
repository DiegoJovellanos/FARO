// faro_db.js · conexión de FARO con Supabase
// Solo lleva la clave PÚBLICA (publishable). Nunca pongas aquí una clave "secret" o "service_role".

const SUPABASE_URL = "https://hweywmcokbqzpdptjbav.supabase.co";
const SUPABASE_KEY = "sb_publishable_l3HbGpw13AlCKQ2NUzqjOQ_VRKiIeuE";

export const habilitado = !!(
  window.supabase &&
  SUPABASE_URL.endsWith(".supabase.co") &&
  !SUPABASE_URL.includes("TU-PROYECTO")
);

const sb = habilitado ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

// crypto.randomUUID solo existe en HTTPS/localhost; con http://IP hace falta alternativa.
export function nuevoId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// ---------- ANOTACIONES ----------
export async function listarAnotaciones() {
  const { data, error } = await sb.from("anotaciones").select("*").order("updated_at");
  if (error) {
    console.warn("[FARO] No se pudieron leer las anotaciones:", error.message);
    return null;
  }
  return data;
}

export async function crearAnotacion(row) {
  const { data, error } = await sb.from("anotaciones").insert(row).select().single();
  if (error) {
    console.warn("[FARO] No se pudo guardar la anotación:", error.message);
    return null;
  }
  return data;
}

export async function actualizarAnotacion(id, cambios) {
  const { error } = await sb.from("anotaciones").update(cambios).eq("id", id);
  if (error) console.warn("[FARO] No se pudo actualizar la anotación:", error.message);
}

// Borrado lógico: la fila se queda en la base de datos con borrada = true.
export function borrarAnotacion(id) {
  return actualizarAnotacion(id, { borrada: true });
}

export function suscribirAnotaciones(callback) {
  return sb
    .channel("faro-anotaciones")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "anotaciones" },
      (payload) => callback(payload.eventType, payload.new),
    )
    .subscribe((estado) => console.log("[FARO] realtime:", estado));
}

// ---------- RELOJ DEL SERVIDOR ----------
// Todos los PCs calculan la posición de los barcos con la hora del servidor, no con su reloj local.
let offsetMs = 0;

export function ahoraServidor() {
  return Date.now() + offsetMs;
}

export async function sincronizarReloj() {
  if (!habilitado) return;
  let mejor = null;
  for (let i = 0; i < 4; i++) {
    const t0 = Date.now();
    const { data, error } = await sb.rpc("server_time_ms");
    const t1 = Date.now();
    if (error || data == null) {
      console.warn("[FARO] No se pudo leer la hora del servidor (¿ejecutaste faro_supabase_2.sql?):", error && error.message);
      continue;
    }
    const rtt = t1 - t0;
    if (!mejor || rtt < mejor.rtt) mejor = { rtt, offset: Number(data) - (t0 + t1) / 2 };
  }
  if (mejor) {
    offsetMs = mejor.offset;
    console.log(`[FARO] reloj sincronizado: desfase ${Math.round(offsetMs)} ms (ida y vuelta ${mejor.rtt} ms)`);
  }
}

// ---------- ÓRDENES DE MOVIMIENTO ----------
export async function listarOrdenes() {
  if (!habilitado) return null;
  const { data, error } = await sb.from("ordenes").select("*");
  if (error) {
    console.warn("[FARO] No se pudieron leer las órdenes:", error.message);
    return null;
  }
  return data;
}

export async function guardarOrden(row) {
  if (!habilitado) return;
  const { error } = await sb.from("ordenes").upsert(row, { onConflict: "unit_id" });
  if (error) console.warn("[FARO] No se pudo guardar la orden:", error.message);
}

export function suscribirOrdenes(callback) {
  return sb
    .channel("faro-ordenes")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "ordenes" },
      (payload) => callback(payload.eventType, payload.new),
    )
    .subscribe((estado) => console.log("[FARO] realtime órdenes:", estado));
}

// ---------- HISTÓRICO DE MOVILIZACIONES ----------
// Cada acción (navegar, parar, cambiar velocidad...) se añade a la tabla "historial".
// Si la tabla no existe todavía, solo avisa en consola y FARO sigue funcionando.
export async function registrarHistorial(fila) {
  if (!habilitado) return;
  const { error } = await sb.from("historial").insert(fila);
  if (error) console.warn("[FARO] No se pudo registrar en el histórico (¿ejecutaste faro_supabase_4.sql?):", error.message);
}