import units from "./Barcos/unidades.js";
//A lo mejor separo las unidades de SASEMAR en otro archivo para que no se mezclen.
import * as db from "./BBDD/faro_db.js";
import lineaCostaSpain from "./00_MapaBase/Linea_Costa_Espana.geojson" with { type: "json" };
import capitanias from "./00_MapaBase/Mar/Capitanias.geojson" with { type: "json" };
import capitaniasAreas from "./00_MapaBase/Mar/Capitanias_AreaTerritorial.geojson" with { type: "json" };
import srrSarMundiales from "./00_MapaBase/Mar/SRR_SARWorld.geojson" with { type: "json" };

// Este bucle ES FUNDAMENTAL para la persistencia porque va asignando id a las unidades
units.forEach((u, i) => {
  u.id = u.id != null && u.id !== "" ? String(u.id) : "u" + String(i + 1).padStart(2, "0");
});
const costaLayer = L.geoJSON(lineaCostaSpain);
const capitaniasLayer = L.geoJSON(capitanias, {
  onEachFeature: (feature, layer) => {
    const nombre = feature.properties?.Capitania;
    if (nombre) {
      layer.bindTooltip(esc(nombre), {
        permanent: true,
        direction: "top",
        offset: [0, -8],
        className: "capitania-label",
      });
    }
  },
});
const capitaniasAreasLayer = L.geoJSON(capitaniasAreas);
const srrSarMundialesLayer = L.geoJSON(srrSarMundiales);
const map = L.map("map");
const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap",
}).addTo(map);
const esri = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, attribution: "Tiles &copy; Esri" },
);
const cartaENC = L.tileLayer.wms("https://ideihm.covam.es/wms/cartaENCp2", {
  layers: "ENC_ES2",
  format: "image/png",
  transparent: true,
  version: "1.3.0",
});
let sarId = 0;
let unidadPendienteSAR = null;

const aisAnimations = {};
const aisShipsData = {};
const vesselLayers = {
  salvamar: L.layerGroup().addTo(map),
  guardamar: L.layerGroup().addTo(map),
  Buque: L.layerGroup().addTo(map),
  remolcador: L.layerGroup().addTo(map),
  helicoptero: L.layerGroup().addTo(map),
  avion: L.layerGroup().addTo(map),
  pesquero: L.layerGroup().addTo(map),
  ferry: L.layerGroup().addTo(map),
  tanker: L.layerGroup().addTo(map),
  otros: L.layerGroup().addTo(map),
};

//PARTE A MEJORAR AIS_OVERLAY
// Descarga config del servidor cada 3 segundos
/*
let lastUpdate = 0;

setInterval(async () => {
  try {
    const response = await fetch(
      "http://AQUI_LA_IP_SERVER:8080/ais_config.json",
      {
        cache: "no-store",
      },
    );

    if (!response.ok) return;

    const config = await response.json();
    updateAISMarkers(config.ships, config.geo_corners, 3000);
  } catch (error) {
    console.warn("[AIS]", error);
  }
}, 3000); // Descarga JSON cada 3 segundos
*/

const layerControl = L.control
  .layers(
    //Basemaps
    {
      "OpenStreetMap": osm,
      "Esri Satélite": esri,
      "Carta ENC": cartaENC,
    },
    //Overlays
    {
      "Línea de costa España": costaLayer,
      "Capitanías": capitaniasLayer,
      "Áreas de Capitanías": capitaniasAreasLayer,
      "SRR SAR Mundiales": srrSarMundialesLayer,
    },
    { collapsed: false }, // options
  )
  .addTo(map);

// Herramienta dinámica de posición del cursor en latitud/longitud.
const MousePositionControl = L.Control.extend({
  options: { position: "bottomleft" },
  onAdd: function () {
    const container = L.DomUtil.create(
      "div",
      "mouse-position-control leaflet-control",
    );
    container.innerHTML = "<b>Posición cursor</b><br>Lat: -- &nbsp; Lon: --";
    L.DomEvent.disableClickPropagation(container);
    return container;
  },
});
const mousePositionControl = new MousePositionControl().addTo(map);
map.on("mousemove", function (e) {
  const lat = e.latlng.lat.toFixed(6);
  const lon = e.latlng.lng.toFixed(6);
  mousePositionControl.getContainer().innerHTML =
    "<b>Posición cursor</b><br>Lat: " + lat + " &nbsp; Lon: " + lon;
});
map.on("mouseout", function () {
  mousePositionControl.getContainer().innerHTML =
    "<b>Posición cursor</b><br>Lat: -- &nbsp; Lon: --";
});

function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (s) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        s
      ],
  );
}
function iconFor(u) {
  if (u.img)
    return L.divIcon({
      className: "",
      html: `<div class="unit-icon"><img src="${u.img}" alt="${esc(u.name)}"></div>`,
      iconSize: [52, 52],
      iconAnchor: [26, 26],
      popupAnchor: [0, -25],
    });
  const initials = esc((u.short || u.name).slice(0, 2).toUpperCase());
  return L.divIcon({
    className: "",
    html: `<div class="unit-icon no-img">${initials}</div>`,
    iconSize: [52, 52],
    iconAnchor: [26, 26],
    popupAnchor: [0, -25],
  });
}
function popupFor(u, idx) {
  const rows = [
    ["Unidad", u.name],
    ["Corto", u.short],
    ["Organismo", u.organismo],
    ["Estado", u.estado],
    ["Tipo/Modelo", u.tipo],
    ["Ubicación", u.ubicacion],
    ["MMSI", u.mmsi],,
  ].filter((r) => r[1] !== null && r[1] !== undefined && r[1] !== "");
  const isLobeira = /lobeira/i.test(String(u.name || ""));
  const isBuenasIntenciones = /buenas intenciones/i.test(String(u.name || ""));
  const controls = isLobeira || isBuenasIntenciones
    ? `<button class="move-btn" disabled>Buque</button>`
    : `<button class="move-btn" id="move-btn-${idx}" onclick="startMoveToLobeira(${idx})">Movilizar</button>

      <button class="move-btn" id="sar-btn-${idx}" onclick="setAreaSAR(${idx})">Asignar área SAR</button>
       <div class="eta" id="eta-${idx}"></div>`;
  return `<div class="popup">${u.img ? `<img src="${u.img}" alt="${esc(u.name)}">` : ""}<h2>${esc(u.name)}</h2><div id="dist-${idx}" style="display:none;margin:-4px 0 8px;font-weight:600;color:#1d4ed8;"></div><table>${rows.map((r) => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join("")}</table>${controls}</div>`;
}

/*
Si se quiere añadir más funcionalidades, hay que introducidr este div entre los 2 botones de la función de arriba:
<div class="popup-controls">
  <button class="move-btn speed-btn" onclick="doubleSpeed(${idx})">Velocidad x2</button>
  <button class="move-btn speed-btn" onclick="stopDoubleSpeed(${idx})">Velocidad /2</button>
  <button class="move-btn stop-btn" onclick="stopTracking(${idx})">Parar tracking</button>
  <button class="move-btn reset-btn" onclick="returnToOriginal(${idx})">Volver al origen</button>
</div>
*/

function popupForDraws(layer) {
  if (!layer) return;

  const type =
    layer instanceof L.Circle
      ? "circle"
      : layer instanceof L.Rectangle
        ? "rectangle"
        : layer instanceof L.Polygon
          ? "polygon"
          : layer instanceof L.Polyline
            ? "polyline"
            : null;

  if (!type) return;

  let infoText = "";
  if (type === "polygon" || type === "rectangle") {
    const latlngs = getFlatLatLngs(layer);
    const area = L.GeometryUtil.geodesicArea(latlngs);
    infoText = `Área: ${(area / 3429904).toFixed(2)} mn²`;
  } else if (type === "circle") {
    const radius = layer.getRadius();
    const area = Math.PI * radius * radius;
    infoText = `Área: ${(area / 3429904).toFixed(2)} mn²`;
  } else if (type === "polyline") {
    const latlngs = layer.getLatLngs();
    let distance = 0;
    for (let i = 1; i < latlngs.length; i++) {
      distance += latlngs[i - 1].distanceTo(latlngs[i]);
    }
    infoText = `Distancia: ${(distance / 1852).toFixed(2)} mn`;
  }

  if (type === "polygon" || type === "rectangle" || type === "circle") {
    const assignedName =
      layer.asignado &&
      Number.isInteger(layer.unidadAsignada) &&
      units[layer.unidadAsignada]
        ? esc(
            units[layer.unidadAsignada].name ||
              units[layer.unidadAsignada].short ||
              `Unidad ${layer.unidadAsignada}`,
          )
        : "No asignada";

    layer.bindPopup(
      `<div class="popup-draw-info"><strong>${esc(infoText)}</strong><br>Unidad asignada: ${assignedName}</div>`,
    );
  } else if (type === "polyline") {
    layer.bindPopup(
      `<div class="popup-draw-info"><strong>${esc(infoText)}</strong></div>`,
    );
  }
}

const group = L.featureGroup().addTo(map);

// Capa editable para dibujos del usuario: polígonos, puntos, círculos y textos.
const drawnItems = new L.FeatureGroup().addTo(map);
layerControl.addOverlay(drawnItems, "Dibujos y anotaciones");

const drawControl = new L.Control.Draw({
  position: "topleft",
  draw: {
    polyline: true,
    rectangle: true,
    circlemarker: false,
    polygon: {
      allowIntersection: false,
      showArea: true,
      shapeOptions: { color: "#2563eb", weight: 3, fillOpacity: 0.18 },
    },
    marker: true,
    circle: {
      shapeOptions: { color: "#dc2626", weight: 3, fillOpacity: 0.12 },
    },
  },
  edit: {
    featureGroup: drawnItems,
    edit: true,
    remove: true,
  },
});
map.addControl(drawControl);

// Prepara una capa dibujada (propia o recibida de otro PC): numeración y clics SAR/popup.
function prepararCapaDibujada(layer, tipo) {
  layer.sarId = ++sarId; // se sustituye por el número del servidor al guardar
  layer.asignado = false;
  if (tipo === "polygon" || tipo === "rectangle" || tipo === "circle") {
    layer.on("click", function () {
      if (unidadPendienteSAR === null) return;

      const idx = unidadPendienteSAR;

      if (layer.asignado) {
        setPopupStatus(idx, `El área SAR ${layer.sarId} ya está asignada.`);
        return;
      }

      layer.asignado = true;
      layer.unidadAsignada = idx;

      units[idx].sarLayer = layer;
      units[idx].sarId = layer.sarId;

      layer.setStyle({
        color: "green",
        fillColor: "green",
      });

      persistirCambios(layer); // guarda la asignación unidad ↔ área

      // AQUÍ SE LANZA LA NAVEGACIÓN AUTOMÁTICAMENTE

      navigateToSAR(idx);

      unidadPendienteSAR = null;
    });
  }
  if (
    tipo === "polygon" ||
    tipo === "rectangle" ||
    tipo === "circle" ||
    tipo === "polyline"
  ) {
    layer.on("click", function () {
      popupForDraws(layer);
      layer.openPopup();
    });
    popupForDraws(layer);
  }
}

map.on(L.Draw.Event.CREATED, function (event) {
  const layer = event.layer;
  prepararCapaDibujada(layer, event.layerType);
  if (event.layerType === "marker") {
    const label = prompt("Nombre o comentario para el punto:", "Punto");
    if (label) {
      layer.options.text = label;
      layer.bindPopup("<b>" + esc(label) + "</b>");
    }
  }
  drawnItems.addLayer(layer);
  persistirNueva(layer);
});

let textMode = false;
let textButtonEl = null;

function textIcon(text) {
  return L.divIcon({
    className: "",
    html: '<div class="text-label">' + esc(text) + "</div>",
    iconAnchor: [0, 0],
  });
}

function bindTextPopup(marker) {
  marker.bindPopup(function () {
    return (
      '<div class="text-popup"><b>Texto</b><br>' +
      esc(marker.options.text || "") +
      '<br><button onclick="editTextAnnotation(' +
      L.stamp(marker) +
      ')">Editar texto</button>' +
      '<button onclick="deleteTextAnnotation(' +
      L.stamp(marker) +
      ')">Borrar</button></div>'
    );
  });
}

function findDrawnLayerByStamp(stamp) {
  let found = null;
  drawnItems.eachLayer(function (layer) {
    if (L.stamp(layer) === stamp) found = layer;
  });
  return found;
}

function editTextAnnotation(stamp) {
  const marker = findDrawnLayerByStamp(stamp);
  if (!marker) return;
  const current = marker.options.text || "";
  const updated = prompt("Editar texto:", current);
  if (updated === null) return;
  marker.options.text = updated;
  marker.setIcon(textIcon(updated));
  persistirCambios(marker);
  bindTextPopup(marker);
  marker.openPopup();
}

function deleteTextAnnotation(stamp) {
  const marker = findDrawnLayerByStamp(stamp);
  if (marker) {
    drawnItems.removeLayer(marker);
    borrarPersistida(marker);
  }
}

window.editTextAnnotation = editTextAnnotation;
window.deleteTextAnnotation = deleteTextAnnotation;

const TextControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd: function () {
    const container = L.DomUtil.create("div", "leaflet-bar leaflet-control");
    const btn = L.DomUtil.create("a", "", container);
    btn.href = "#";
    btn.title = "Escribir texto sobre el mapa";
    btn.innerHTML = "T";
    btn.style.fontWeight = "bold";
    btn.style.fontSize = "17px";
    btn.style.lineHeight = "30px";
    textButtonEl = btn;
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.on(btn, "click", function (e) {
      L.DomEvent.preventDefault(e);
      textMode = !textMode;
      if (textMode) {
        btn.classList.add("text-tool-active");
        map.getContainer().style.cursor = "crosshair";
      } else {
        btn.classList.remove("text-tool-active");
        map.getContainer().style.cursor = "";
      }
    });
    return container;
  },
});
map.addControl(new TextControl());

map.on("click", function (e) {
  if (!textMode) return;
  const text = prompt("Texto a escribir sobre el mapa:", "Texto");
  if (text) {
    const marker = L.marker(e.latlng, {
      icon: textIcon(text),
      draggable: true,
      text: text,
      esTexto: true,
    });
    bindTextPopup(marker);
    prepararTexto(marker);
    drawnItems.addLayer(marker);
    persistirNueva(marker);
    marker.openPopup();
  }
  textMode = false;
  if (textButtonEl) textButtonEl.classList.remove("text-tool-active");
  map.getContainer().style.cursor = "";
});
const markers = [];
const animations = {};
const tracks = {};
const speedMultipliers = {};
const originalPositions = {};
const MOVE_DURATION_MS = 10 * 60 * 1000; // 10 minutos de tiempo real a velocidad normal
const ARRIVAL_RADIUS_M = 250; // inmediaciones del Lobeira
const lobeiraIndex = units.findIndex((u) =>
  /lobeira/i.test(String(u.name || "")),
);
const lobeira = lobeiraIndex >= 0 ? units[lobeiraIndex] : null;

function destinationNearLobeira(idx) {
  // Punto determinista alrededor del Lobeira para que las unidades no se solapen al llegar.
  const angle = (idx * 137.508 * Math.PI) / 180;
  const radius = ARRIVAL_RADIUS_M * (0.35 + (idx % 7) / 10);
  const dLat = (radius * Math.cos(angle)) / 111320;
  const dLon =
    (radius * Math.sin(angle)) /
    (111320 * Math.cos(((lobeira.lat || 0) * Math.PI) / 180));
  return L.latLng(lobeira.lat + dLat, lobeira.lon + dLon);
}

function isNearLobeira(idx) {
  if (!markers[idx] || !lobeira) return false;

  const current = markers[idx].getLatLng();
  const lobeiraPos = L.latLng(lobeira.lat, lobeira.lon);

  return current.distanceTo(lobeiraPos) <= ARRIVAL_RADIUS_M;
}

function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function setPopupStatus(idx, text) {
  const eta = document.getElementById(`eta-${idx}`);
  if (eta) eta.textContent = text;
}

function setMoveButton(idx, text, disabled) {
  const btn = document.getElementById(`move-btn-${idx}`);
  if (btn) {
    btn.textContent = text;
    btn.disabled = !!disabled;
  }
}

function calculateBearing(from, to) {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dlon = ((to.lng - from.lng) * Math.PI) / 180;

  const y = Math.sin(dlon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dlon);

  let bearing = Math.atan2(y, x);
  bearing = (bearing * 180) / Math.PI;
  bearing = (bearing + 360) % 360;

  return Math.round(bearing);
}

/*function updateAISMarkers(ships, corners) {
  Object.entries(ships).forEach(([shipId, ship]) => {
    if (!ship.lat || !ship.lon) return;

    const latLng = L.latLng(ship.lat, ship.lon);

    const marker = L.marker(latLng, {
      icon: createAISIcon(ship.cog || 0, getAISColor(ship.ship_type)),
      title: ship.name || shipId,
    })
      .bindPopup(() => popupFor(ship, idx))(
        `
      <div>
        <b>${ship.name}</b><br>
        MMSI: ${ship.mmsi}<br>
        Tipo: ${ship.ship_type}<br>
        COG: ${ship.cog}°<br>
        ${ship.lat.toFixed(6)}, ${ship.lon.toFixed(6)}
      </div>
    `,
      )
      .addTo(map);
  });
}*/

// Función que renderiza los barcos del AIS XVR
function updateAISMarkers(ships, corners, animationDuration = 3000) {
  if (!ships || typeof ships !== "object") return;

  const currentShipIds = new Set(Object.keys(ships));
  const trackedShipIds = new Set(Object.keys(aisShipsData));

  // ┌─ ELIMINAR markers de barcos que ya no existen
  trackedShipIds.forEach((shipId) => {
    if (!currentShipIds.has(shipId)) {
      // Cancelar animación si está corriendo
      if (aisAnimations[shipId]) {
        cancelAnimationFrame(aisAnimations[shipId].frame);
        delete aisAnimations[shipId];
      }

      // Eliminar marker del mapa
      if (aisShipsData[shipId] && aisShipsData[shipId].marker) {
        const marker = aisShipsData[shipId].marker;
        if (marker && map) {
          map.removeLayer(marker);
        }
      }

      delete aisShipsData[shipId];
    }
  });

  // ┌─ ACTUALIZAR o CREAR markers
  Object.entries(ships).forEach(([shipId, ship]) => {
    if (!ship.lat || !ship.lon) return;

    const newLatLng = L.latLng(ship.lat, ship.lon);
    const color = getAISColor(ship.ship_type || "");

    // ┌─ Si marker ya existe
    if (aisShipsData[shipId]) {
      const oldData = aisShipsData[shipId];
      const oldLatLng = oldData.latLng;

      // Guardar datos antes de animar
      aisShipsData[shipId] = {
        ...oldData,
        latLng: newLatLng,
        color: color,
        ship: ship,
      };

      // Cancelar animación anterior si existe
      if (aisAnimations[shipId]) {
        cancelAnimationFrame(aisAnimations[shipId].frame);
      }

      // Iniciar nueva animación
      animateMarkerMovement(
        shipId,
        oldData.marker,
        oldLatLng,
        newLatLng,
        color,
        animationDuration,
      );
    } else {
      // ┌─ Crear marker nuevo (sin animación, es la primera vez)
      const marker = L.marker(newLatLng, {
        icon: createAISIcon(0, color, ship.name),
        title: ship.name || shipId,
      })
        .bindPopup(() => popupFor(ship, shipId))(
          `
        <div style="font-family: monospace; font-size: 12px;">
          <b>${ship.name || shipId}</b><br>
          <table style="font-size: 11px;">
            <tr><td>MMSI:</td><td>${ship.mmsi || "?"}</td></tr>
            <tr><td>Tipo:</td><td>${ship.ship_type || "Unknown"}</td></tr>
            <tr><td>Posición:</td><td>${ship.lat.toFixed(6)}, ${ship.lon.toFixed(6)}</td></tr>
          </table>
        </div>
      `,
        )
        .addTo(map);

      // Almacenar
      aisShipsData[shipId] = {
        marker: marker,
        latLng: newLatLng,
        color: color,
        ship: ship,
      };
    }
  });
}

function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function createAISIcon(heading, color, name) {
  heading = heading || 0;
  color = color || "#808080";
  const label = name ? escapeHTML(name) : "";

  return L.divIcon({
    className: "",
    html: `
      <div style="position: relative; width: 32px; height: 32px;">
        <svg width="32" height="32" viewBox="0 0 24 24"
          style="transform: rotate(${heading}deg); filter: drop-shadow(0 2px 4px rgba(0,0,0,0.3));">
          <path d="M12 1 L21 23 L12 18 L3 23 Z"
            fill="${color}" stroke="#000" stroke-width="1" />
        </svg>
        ${label ? `
        <span style="
          position: absolute;
          left: 36px;
          top: 50%;
          transform: translateY(-50%);
          white-space: nowrap;
          pointer-events: none;
          text-shadow: -1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff, 1px 1px 0 #fff;
        ">
          <span style="display: block; font: 600 11px/1.2 Arial, sans-serif; color: #000;">${label}</span>
          <span class="ais-dist" style="display: none; font: 600 10px/1.2 Arial, sans-serif; color: #1d4ed8;"></span>
        </span>` : ""}
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });
}

function getAISColor(tipo) {
  tipo = (tipo || "").toUpperCase();

  if (tipo.includes("SALVAMAR")) return "#ff6600";
  if (tipo.includes("GUARDAMAR")) return "#0000ff";
  if (tipo.includes("BUQUE")) return "#F5DD27";
  if (tipo.includes("HELICÓPTERO")) return "#00aa00";
  if (tipo.includes("AVIÓN")) return "#003f00";
  if (tipo.includes("REMOLCADOR")) return "#07fff3";
  if (tipo.includes("FERRY")) return "#ff00f2";
  if (tipo.includes("PESQUERO")) return "#8000ff";
  if (tipo.includes("CARGO")) return "#80f180";
  if (tipo.includes("TANKER")) return "#ff0000";
  if (tipo.includes("PASSENGER")) return "#004ad3";

  return "#808080";
}

function getLayerForType(tipo) {
  tipo = (tipo || "").toUpperCase();

  if (tipo.includes("SALVAMAR")) return vesselLayers.salvamar;
  if (tipo.includes("GUARDAMAR")) return vesselLayers.guardamar;
  if (tipo.includes("BUQUE")) return vesselLayers.Buque;
  if (tipo.includes("HELICÓPTERO")) return vesselLayers.helicoptero;
  if (tipo.includes("AVIÓN")) return vesselLayers.avion;
  if (tipo.includes("REMOLCADOR")) return vesselLayers.remolcador;
  if (tipo.includes("FERRY")) return vesselLayers.ferry;
  if (tipo.includes("PESQUERO")) return vesselLayers.pesquero;
  if (tipo.includes("CARGO")) return vesselLayers.cargo;
  if (tipo.includes("TANKER")) return vesselLayers.tanker;
  if (tipo.includes("PASSENGER")) return vesselLayers.passenger;

  return vesselLayers.otros;
}

function animateMarkerMovement(
  shipId,
  marker,
  fromLatLng,
  toLatLng,
  color,
  duration,
) {
  const startTime = performance.now();
  let animationFrame = null;

  function animate(currentTime) {
    const elapsed = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);

    // Interpolar posición
    const lat = fromLatLng.lat + (toLatLng.lat - fromLatLng.lat) * progress;
    const lng = fromLatLng.lng + (toLatLng.lng - fromLatLng.lng) * progress;
    const currentLatLng = L.latLng(lat, lng);

    // Calcular bearing entre posición anterior y actual
    const heading = calculateBearing(fromLatLng, currentLatLng);

    // Actualizar marker
    marker.setLatLng(currentLatLng);
    marker.setIcon(createAISIcon(heading, color, ship.name));

    // Actualizar popup con info actual
    const ship = aisShipsData[shipId].ship;
    marker.setPopupContent(
      `
      <div style="font-family: monospace; font-size: 12px;">
        <b>${ship.name || shipId}</b><br>
        <table style="font-size: 11px;">
          <tr><td>MMSI:</td><td>${ship.mmsi || "?"}</td></tr>
          <tr><td>Tipo:</td><td>${ship.ship_type || "Unknown"}</td></tr>
          <tr><td>Rumbo:</td><td>${heading}°</td></tr>
          <tr><td>Posición:</td><td>${lat.toFixed(6)}, ${lng.toFixed(6)}</td></tr>
        </table>
      </div>
    `,
    );

    // Continuar animación si no ha terminado
    if (progress < 1) {
      animationFrame = requestAnimationFrame(animate);
    } else {
      // Animación terminada
      delete aisAnimations[shipId];
    }
  }

  animationFrame = requestAnimationFrame(animate);

  // Guardar referencia a la animación para cancelarla si es necesario
  aisAnimations[shipId] = {
    frame: animationFrame,
    startTime: startTime,
  };
}

/**
 * Limpia todos los markers AIS
 */
function clearAISMarkers() {
  // Cancelar todas las animaciones
  Object.entries(aisAnimations).forEach(([shipId, anim]) => {
    cancelAnimationFrame(anim.frame);
  });

  // Eliminar markers del mapa
  Object.entries(aisShipsData).forEach(([shipId, data]) => {
    if (data.marker && map) {
      map.removeLayer(data.marker);
    }
  });

  aisAnimations = {};
  aisShipsData = {};
}

function setAreaSAR(idx) {
  if (!lobeira || idx === lobeiraIndex || !markers[idx]) return;

  unidadPendienteSAR = idx;

  setPopupStatus(idx, "Seleccione un polígono SAR haciendo clic sobre él.");
}

function getPolygonCenter(layer) {
  return layer.getBounds().getCenter();
}

function getFlatLatLngs(layer) {
  var latlngs = layer.getLatLngs();
  while (latlngs && !L.LineUtil.isFlat(latlngs)) {
    latlngs = latlngs[0];
  }
  return latlngs || [];
}

//Esta función es para que salga el área de los polígonos y círculos al editarlos
map.on("draw:edited", function (e) {
  var layers = e.layers;
  layers.eachLayer(function (layer) {
    var type =
      layer instanceof L.Circle
        ? "circle"
        : layer instanceof L.Rectangle
          ? "rectangle"
          : layer instanceof L.Polygon
            ? "polygon"
            : layer instanceof L.Polyline
              ? "polyline"
              : null;

    if (type === "polygon") {
      var latlngs = getFlatLatLngs(layer);
      var area = L.GeometryUtil.geodesicArea(latlngs);
      var areaMillasNauticas = (area / 3429904).toFixed(2);
      layer.bindPopup("Área: " + areaMillasNauticas + " mn²").openPopup();
    } else if (type === "polyline") {
      var latlngs = layer.getLatLngs();
      var distance = 0;
      for (var i = 1; i < latlngs.length; i++) {
        distance += latlngs[i - 1].distanceTo(latlngs[i]);
      }
      var distanceMillasNauticas = (distance / 1852).toFixed(2);
      layer
        .bindPopup("Distancia: " + distanceMillasNauticas + " mn")
        .openPopup();
    } else if (type === "circle") {
      var radius = layer.getRadius();
      var area = Math.PI * radius * radius;
      var areaMillasNauticas = (area / 3429904).toFixed(2);
      layer.bindPopup("Área: " + areaMillasNauticas + " mn²").openPopup();
    } else if (type === "rectangle") {
      var bounds = layer.getBounds();
      var area =
        bounds.getNorthEast().distanceTo(bounds.getSouthWest()) *
        bounds.getNorthWest().distanceTo(bounds.getSouthEast());
      var areaMillasNauticas = (area / 3429904).toFixed(2);
      layer.bindPopup("Área: " + areaMillasNauticas + " mn²").openPopup();
    }
  });
});

window.setAreaSAR = setAreaSAR;
window.startMoveToLobeira = startMoveToLobeira;
window.doubleSpeed = doubleSpeed;
window.stopTracking = stopTracking;
window.returnToOriginal = returnToOriginal;
window.stopDoubleSpeed = stopDoubleSpeed;
units.forEach((u, idx) => {
  if (typeof u.lat === "number" && typeof u.lon === "number") {
    const marker = L.marker([u.lat, u.lon], {
      icon: createAISIcon(u.cog || 0, getAISColor(u.tipo), u.name ), //Anteriormente iconFor(u) pero ahora usamos createAISIcon para flechas AIS
      title: u.name,
    }).bindPopup(() => popupFor(u, idx));
    const layer = getLayerForType(u.tipo);

    marker.addTo(layer);
    markers[idx] = marker;
    originalPositions[idx] = L.latLng(u.lat, u.lon);
    speedMultipliers[idx] = 1;
    marker.addTo(group);
  }
});

map.fitBounds(group.getBounds().pad(0.18));
L.control.scale({ imperial: false }).addTo(map);

//Filtro de capas de barcos por tipo
document.querySelectorAll("#vessel-filter-panel input").forEach((cb) => {
  cb.addEventListener("change", function () {
    const layer = vesselLayers[this.dataset.layer];

    if (this.checked) {
      map.addLayer(layer);
    } else {
      map.removeLayer(layer);
    }
  });
});

//Añadir el botón de filtro de barcos como un botón del menu leaflet
const FilterControl = L.Control.extend({
  options: {
    position: "topleft",
  },

  onAdd: function () {
    const container = L.DomUtil.create("div", "leaflet-bar");
    const panel = document.getElementById("vessel-filter-panel");
    panel.classList.add("hidden");
    container.innerHTML = `
  <svg width="20" height="20" viewBox="0 0 24 24">
    <path
      d="M12 1 L21 23 L12 18 L3 23 Z"
      fill="#ff0080"
      stroke="#000"
      stroke-width="1"
    />
  </svg>
`;

    container.style.background = "#ffffff";
    container.style.width = "30px";
    container.style.height = "30px";
    container.style.lineHeight = "30px";
    container.style.display = "flex";
    container.style.alignItems = "center";
    container.style.justifyContent = "center";
    container.style.cursor = "pointer";

    L.DomEvent.on(container, "click", () => {
      panel.classList.toggle("hidden");
    });

    return container;
  },
});

map.addControl(new FilterControl());

// =====================================================================
// PERSISTENCIA DE ANOTACIONES (Supabase) · dibujos, áreas SAR y textos
// =====================================================================
const layersPorId = new Map(); // id de la base de datos -> capa Leaflet
const coordALatLng = ([lng, lat]) => L.latLng(lat, lng);

// Serialización con claves ordenadas, para comparar filas sin falsos cambios.
function canon(o) {
  if (Array.isArray(o)) return "[" + o.map(canon).join(",") + "]";
  if (o && typeof o === "object") {
    return (
      "{" +
      Object.keys(o)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canon(o[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(o);
}
const sigDeRow = (r) => canon([r.tipo, r.geojson, r.radius, r.texto, r.unidad_id]);

function tipoDeCapa(layer) {
  if (layer instanceof L.Circle) return "circle";
  if (layer instanceof L.Rectangle) return "rectangle";
  if (layer instanceof L.Polygon) return "polygon";
  if (layer instanceof L.Polyline) return "polyline";
  if (layer instanceof L.Marker) return layer.options.esTexto ? "text" : "marker";
  return null;
}

function capaARow(layer) {
  const tipo = tipoDeCapa(layer);
  if (!tipo) return null;
  const idx =
    layer.asignado && Number.isInteger(layer.unidadAsignada)
      ? layer.unidadAsignada
      : null;
  return {
    tipo,
    geojson: layer.toGeoJSON().geometry,
    radius: tipo === "circle" ? layer.getRadius() : null,
    texto: layer.options && layer.options.text ? layer.options.text : null,
    unidad_id: idx !== null && units[idx] ? units[idx].id || null : null,
  };
}

function capaDesdeRow(row) {
  const g = row.geojson;
  const estiloPoligono = { color: "#2563eb", weight: 3, fillOpacity: 0.18 };
  switch (row.tipo) {
    case "circle":
      return L.circle(coordALatLng(g.coordinates), {
        radius: row.radius || 100,
        color: "#dc2626",
        weight: 3,
        fillOpacity: 0.12,
      });
    case "rectangle":
      return L.rectangle(
        L.latLngBounds(g.coordinates[0].map(coordALatLng)),
        { color: "#3388ff", weight: 4, opacity: 0.5, fillOpacity: 0.2 },
      );
    case "polygon":
      return L.polygon(g.coordinates[0].map(coordALatLng), estiloPoligono);
    case "polyline":
      return L.polyline(g.coordinates.map(coordALatLng));
    case "marker": {
      const m = L.marker(coordALatLng(g.coordinates), {
        text: row.texto || undefined,
      });
      if (row.texto) m.bindPopup("<b>" + esc(row.texto) + "</b>");
      return m;
    }
    case "text": {
      const m = L.marker(coordALatLng(g.coordinates), {
        icon: textIcon(row.texto || ""),
        draggable: true,
        text: row.texto || "",
        esTexto: true,
      });
      bindTextPopup(m);
      return m;
    }
    default:
      return null;
  }
}

function actualizarCapaExistente(layer, row) {
  const g = row.geojson;
  switch (row.tipo) {
    case "circle":
      layer.setLatLng(coordALatLng(g.coordinates));
      layer.setRadius(row.radius || layer.getRadius());
      break;
    case "rectangle":
      layer.setBounds(L.latLngBounds(g.coordinates[0].map(coordALatLng)));
      break;
    case "polygon":
      layer.setLatLngs(g.coordinates[0].map(coordALatLng));
      break;
    case "polyline":
      layer.setLatLngs(g.coordinates.map(coordALatLng));
      break;
    case "marker":
      layer.setLatLng(coordALatLng(g.coordinates));
      break;
    case "text":
      layer.setLatLng(coordALatLng(g.coordinates));
      layer.options.text = row.texto || "";
      layer.setIcon(textIcon(row.texto || ""));
      break;
  }
  if (row.unidad_id && !layer.asignado) aplicarAsignacion(layer, row.unidad_id);
}

// Marca el área como asignada a una unidad (solo visual; no lanza la navegación).
function aplicarAsignacion(layer, unidadId) {
  if (!unidadId) return;
  const idx = units.findIndex((u) => u.id === unidadId);
  if (idx < 0) return;
  layer.asignado = true;
  layer.unidadAsignada = idx;
  units[idx].sarLayer = layer;
  units[idx].sarId = layer.sarId;
  if (layer.setStyle) layer.setStyle({ color: "green", fillColor: "green" });
}

function prepararTexto(marker) {
  marker.on("dragend", () => persistirCambios(marker));
}

async function persistirNueva(layer) {
  if (!db.habilitado) return;
  const row = capaARow(layer);
  if (!row) return;
  layer.dbId = db.nuevoId();
  layer.dbSig = sigDeRow(row);
  layer.dbPendiente = true;
  layersPorId.set(layer.dbId, layer);
  const guardado = await db.crearAnotacion({ id: layer.dbId, ...row });
  layer.dbPendiente = false;
  if (guardado && guardado.numero != null) layer.sarId = guardado.numero;
}

async function persistirCambios(layer) {
  if (!db.habilitado || !layer.dbId) return;
  const row = capaARow(layer);
  if (!row) return;
  layer.dbSig = sigDeRow(row);
  await db.actualizarAnotacion(layer.dbId, row);
}

function borrarPersistida(layer) {
  if (!db.habilitado || !layer.dbId) return;
  layersPorId.delete(layer.dbId);
  db.borrarAnotacion(layer.dbId);
}

// Aplica una fila de la base de datos al mapa (crear, actualizar o quitar). Es idempotente.
function aplicarFilaAnotacion(row) {
  const existente = layersPorId.get(row.id);
  if (row.borrada) {
    if (existente) {
      drawnItems.removeLayer(existente);
      layersPorId.delete(row.id);
    }
    return;
  }
  const sig = sigDeRow(row);
  if (existente) {
    if (existente.dbSig === sig) return; // eco de un cambio propio
    actualizarCapaExistente(existente, row);
    existente.dbSig = sig;
    return;
  }
  const layer = capaDesdeRow(row);
  if (!layer) return;
  prepararCapaDibujada(layer, row.tipo);
  if (row.numero != null) layer.sarId = row.numero;
  layer.dbId = row.id;
  layer.dbSig = sig;
  if (row.tipo === "text") prepararTexto(layer);
  aplicarAsignacion(layer, row.unidad_id);
  drawnItems.addLayer(layer);
  layersPorId.set(row.id, layer);
}

async function recargarAnotaciones() {
  const rows = await db.listarAnotaciones();
  if (!rows) return;
  const vistos = new Set();
  rows.forEach((r) => {
    vistos.add(r.id);
    aplicarFilaAnotacion(r);
  });
  layersPorId.forEach((layer, id) => {
    if (!vistos.has(id) && !layer.dbPendiente) {
      drawnItems.removeLayer(layer);
      layersPorId.delete(id);
    }
  });
}

map.on(L.Draw.Event.EDITED, (e) => e.layers.eachLayer(persistirCambios));
map.on(L.Draw.Event.DELETED, (e) => e.layers.eachLayer(borrarPersistida));

function iniciarPersistencia() {
  if (!db.habilitado) {
    console.warn(
      "[FARO] Persistencia desactivada: configura SUPABASE_URL en faro_db.js y comprueba que carga supabase-js.",
    );
    return;
  }
  db.suscribirAnotaciones((evento, row) => {
    if (row && row.id) aplicarFilaAnotacion(row);
  });
  recargarAnotaciones();
  setInterval(recargarAnotaciones, 30000); // red de seguridad por si se pierde algún evento
}
iniciarPersistencia();

// =====================================================================
// MOVIMIENTO SINCRONIZADO · órdenes compartidas (Supabase)
// Se comparte la ORDEN de cada unidad (origen, destino, hora de inicio, duración, velocidad).
// Cada PC calcula la posición con la hora del servidor y anima el movimiento en local.
// Estados: "origen" (en su posición inicial), "navegando", "parada".
// =====================================================================
const ordenes = {}; // idx -> orden vigente
const ordenSigs = {}; // idx -> firma de la última orden aplicada
const sigsPropias = {}; // idx -> firmas de órdenes emitidas desde este PC (para ignorar su eco)
const bloqueoHasta = {}; // idx -> hasta cuándo se ignoran órdenes ajenas tras una acción propia
const rumbo = {}; // idx -> rumbo (grados) de la flecha
const trazaBase = {}; // idx -> puntos ya recorridos de órdenes anteriores (null = sin traza)

const sigOrden = (r) =>
  canon([r.estado, r.from_lat, r.from_lon, r.to_lat, r.to_lon, r.t0_ms, r.duracion_ms, r.velocidad, r.sar_id || null, r.ruta || null]);

function aplicarRumbo(idx) {
  const r = rumbo[idx];
  const m = markers[idx];
  if (r == null || !m || !m._icon) return;
  const svg = m._icon.querySelector("svg");
  if (!svg) return;
  const v = `rotate(${r}deg)`;
  if (svg.style.transform !== v) svg.style.transform = v;
}

// ---- Distancia restante (millas náuticas) bajo el nombre de la unidad ----
const distTexto = {}; // idx -> texto mostrado ("12.4 mn", "En destino" o "")

function formatoMn(metros) {
  const mn = metros / 1852;
  return (mn >= 10 ? mn.toFixed(1) : mn.toFixed(2)) + " mn";
}

// Pinta el texto en la etiqueta del mapa y en el popup (si está abierto).
function aplicarDistancia(idx) {
  const texto = distTexto[idx] || "";
  const m = markers[idx];
  if (m && m._icon) {
    const el = m._icon.querySelector(".ais-dist");
    if (el) {
      el.textContent = texto;
      el.style.display = texto ? "block" : "none";
    }
  }
  const p = document.getElementById(`dist-${idx}`);
  if (p) {
    p.textContent = texto ? `Distancia restante: ${texto}` : "";
    p.style.display = texto ? "block" : "none";
  }
}

// Distancia en línea recta desde la posición actual hasta el destino de la orden.
// Texto y botón del popup según el estado de la orden.
function refrescarUI(idx) {
  const o = ordenes[idx];
  if (!o) return;
  actualizarDistancia(idx, o);
  if (o.estado === "navegando") {
    const resta = Math.max(0, o.t0 + o.dur - db.ahoraServidor());
    if (resta > 0) {
      setMoveButton(idx, `Navegando x${o.vel}...`, true);
      setPopupStatus(idx, `Tiempo restante: ${formatRemaining(resta)} | Velocidad x${o.vel}`);
    } else {
      setMoveButton(idx, "Llegada completada", true);
      setPopupStatus(
        idx,
        o.sarId ? "Llegada al Área SAR." : "Llegada a las inmediaciones del Lobeira.",
      );
    }
  } else if (o.estado === "parada") {
    setMoveButton(idx, "Reanudar hacia Lobeira", false);
    setPopupStatus(
      idx,
      "Tracking dinámico detenido. La traza queda visible hasta reanudar o volver al origen.",
    );
  } else if (o.estado === "origen") {
    setMoveButton(idx, "Navegar hacia Lobeira (30 min)", false);
  }
}

// Un fotograma de una unidad en navegación. Devuelve true si todavía no ha llegado.
let bucleActivo = false;
function arrancarBucle() {
  if (bucleActivo) return;
  bucleActivo = true;
  requestAnimationFrame(bucle);
}
function bucle() {
  const ahora = db.ahoraServidor();
  let activos = 0;
  for (const clave of Object.keys(ordenes)) {
    const idx = Number(clave);
    const o = ordenes[idx];
    if (o.estado === "navegando" && !o.llegado && markers[idx]) {
      if (actualizarPosicionOrden(idx, ahora)) activos++;
    }
  }
  if (activos > 0) requestAnimationFrame(bucle);
  else bucleActivo = false;
}

// Aplica una fila de la tabla "ordenes" (propia o recibida de otro PC). Es idempotente.
// Crea una orden: se aplica al instante en este PC y se envía al servidor para los demás.
// factor 2 = velocidad x2, factor 0.5 = velocidad /2
function doubleSpeed(idx) {
  cambiarVelocidad(idx, 2);
}
function stopDoubleSpeed(idx) {
  cambiarVelocidad(idx, 0.5);
}

function returnToOriginal(idx) {
  if (!markers[idx] || !originalPositions[idx] || idx === lobeiraIndex) return;
  emitirOrden(idx, { estado: "origen", vel: 1 }, "origen");
  setPopupStatus(idx, "Unidad devuelta a la posición original de la capa.");
}

// ---------------------------------------------------------------------
// RUTAS POR AGUA: la orden lleva la ruta completa (lista de puntos); la animación la recorre
// a velocidad constante. Si no hay router, la ruta es una línea recta origen → destino.
// ---------------------------------------------------------------------
let router = null;
import("./Sistema Waypoints/ruta_mar.js")
  .then((m) => {
    router = m;
    console.log("[FARO] rutas por agua activadas");
  })
  .catch((e) => console.warn("[FARO] Sin rutas por agua (falta ruta_mar.js o sus datos); se usará línea recta:", e.message));

const esAereo = (idx) => /helic|avi[oó]n/i.test(units[idx].tipo || "");
const acotar01 = (x) => Math.min(1, Math.max(0, x));

// Ruta [L.LatLng, ...] de una unidad entre dos puntos. Aeronaves y fallos: línea recta.
function calcularRuta(idx, desde, hasta) {
  if (router && !esAereo(idx)) {
    try {
      const o = originalPositions[idx];
      const r = router.rutaUnidad(
        units[idx].id,
        { lat: o.lat, lng: o.lng },
        { lat: desde.lat, lng: desde.lng },
        { lat: hasta.lat, lng: hasta.lng },
      );
      if (r && r.length >= 2) return r.map(([la, lo]) => L.latLng(la, lo));
    } catch (e) {
      console.warn("[FARO] La ruta por agua falló; se usa línea recta:", e);
    }
  }
  return [L.latLng(desde.lat, desde.lng), L.latLng(hasta.lat, hasta.lng)];
}

// Rellena o.ruta, o.acum (metros acumulados), o.total, o.from y o.to a partir de una lista de puntos.
function prepararRuta(o, lista) {
  let pts = null;
  if (Array.isArray(lista) && lista.length >= 2) {
    pts = lista.map((p) => (Array.isArray(p) ? L.latLng(p[0], p[1]) : L.latLng(p.lat, p.lng)));
  } else if (o.from && o.to) {
    pts = [o.from, o.to];
  }
  if (!pts) {
    o.ruta = null;
    return;
  }
  o.ruta = pts;
  o.from = pts[0];
  o.to = pts[pts.length - 1];
  o.acum = [0];
  for (let i = 1; i < pts.length; i++) o.acum.push(o.acum[i - 1] + pts[i - 1].distanceTo(pts[i]));
  o.total = o.acum[o.acum.length - 1];
}

// Punto de la ruta tras recorrer la fracción t (0..1) de su longitud. seg = tramo en el que está.
function puntoEnRuta(o, t) {
  const s = o.total * t;
  const a = o.acum;
  let lo = 0;
  let hi = a.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const largo = a[lo + 1] - a[lo];
  const f = largo > 0 ? (s - a[lo]) / largo : 0;
  const p = o.ruta[lo];
  const q = o.ruta[lo + 1];
  return { pos: L.latLng(p.lat + (q.lat - p.lat) * f, p.lng + (q.lng - p.lng) * f), seg: lo };
}

// Lo que queda de ruta desde la posición actual: [posición, nodos pendientes...]
function restoRuta(o, ahora) {
  const { pos, seg } = puntoEnRuta(o, acotar01((ahora - o.t0) / o.dur));
  return [pos, ...o.ruta.slice(seg + 1)];
}

// Nodos de la orden previa ya recorridos cuando empezó la nueva (para no perder la traza).
function recorridoPrevio(previa, t0) {
  if (!previa || previa.estado !== "navegando" || !previa.ruta || !(previa.dur > 0)) return [];
  const { seg } = puntoEnRuta(previa, acotar01((t0 - previa.t0) / previa.dur));
  return previa.ruta.slice(0, seg + 1);
}

function posicionCalculada(idx, ahora) {
  const o = ordenes[idx];
  if (o && o.estado === "navegando" && o.ruta && o.dur > 0) {
    return puntoEnRuta(o, acotar01((ahora - o.t0) / o.dur)).pos;
  }
  if (o && o.estado === "parada" && o.from) return o.from;
  return markers[idx].getLatLng();
}

// Traza naranja: puntos de órdenes anteriores + nodos de la ruta ya recorridos + posición actual.
function actualizarTraza(idx, pos, seg) {
  const base = trazaBase[idx];
  if (!base) return;
  const o = ordenes[idx];
  const pts = base.concat(o && o.ruta && seg != null ? o.ruta.slice(0, seg + 1) : [], [pos]);
  if (!tracks[idx]) {
    tracks[idx] = L.polyline(pts, {
      color: "#ff7800",
      weight: 3,
      opacity: 0.85,
      dashArray: "8,6",
    }).addTo(group);
    tracks[idx].bringToBack();
  } else {
    tracks[idx].setLatLngs(pts);
  }
}

function quitarTraza(idx) {
  if (tracks[idx]) group.removeLayer(tracks[idx]);
  tracks[idx] = null;
  trazaBase[idx] = null;
}

// Distancia restante a lo largo de la ruta.
function actualizarDistancia(idx, o) {
  let texto = "";
  if (o.ruta && o.estado === "navegando") {
    const t = o.dur > 0 ? acotar01((db.ahoraServidor() - o.t0) / o.dur) : 1;
    texto = o.llegado || t >= 1 ? "En destino" : formatoMn(o.total * (1 - t));
  } else if (o.ruta && o.estado === "parada") {
    texto = formatoMn(o.total);
  }
  if (distTexto[idx] !== texto) {
    distTexto[idx] = texto;
    aplicarDistancia(idx);
  }
}

// Un fotograma de una unidad en navegación. Devuelve true si todavía no ha llegado.
function actualizarPosicionOrden(idx, ahora) {
  const o = ordenes[idx];
  const t = o.dur > 0 ? acotar01((ahora - o.t0) / o.dur) : 1;
  const { pos, seg } = puntoEnRuta(o, t);
  markers[idx].setLatLng(pos);
  rumbo[idx] = calculateBearing(o.ruta[seg], o.ruta[seg + 1]);
  actualizarTraza(idx, pos, seg);
  aplicarRumbo(idx);
  refrescarUI(idx);
  if (t >= 1) {
    o.llegado = true;
    return false;
  }
  return true;
}

// Aplica una fila de la tabla "ordenes" (propia o recibida de otro PC). Es idempotente.
function aplicarFilaOrden(row, esPropia) {
  if (!row.unit_id) return;
  const idx = units.findIndex((u) => u.id === row.unit_id);
  if (idx < 0 || idx === lobeiraIndex || !markers[idx]) return;
  const sig = sigOrden(row);
  if (!esPropia) {
    if ((sigsPropias[idx] || []).includes(sig)) return; // eco de una acción nuestra
    if (Date.now() < (bloqueoHasta[idx] || 0)) return; // acabamos de actuar: no pisar con datos viejos
  }
  if (ordenSigs[idx] === sig) return;
  ordenSigs[idx] = sig;

  const previa = ordenes[idx];
  const o = {
    estado: row.estado,
    from: row.from_lat != null ? L.latLng(row.from_lat, row.from_lon) : null,
    to: row.to_lat != null ? L.latLng(row.to_lat, row.to_lon) : null,
    t0: row.t0_ms != null ? Number(row.t0_ms) : null,
    dur: row.duracion_ms != null ? Number(row.duracion_ms) : null,
    vel: row.velocidad || 1,
    sarId: row.sar_id || null,
    llegado: false,
  };
  prepararRuta(o, row.ruta);
  ordenes[idx] = o;
  speedMultipliers[idx] = o.vel;

  const mismoDestino =
    previa &&
    (previa.estado === "navegando" || previa.estado === "parada") &&
    previa.to &&
    o.to &&
    previa.to.distanceTo(o.to) < 50;

  if (o.estado === "origen") {
    quitarTraza(idx);
    markers[idx].setLatLng(originalPositions[idx]);
    rumbo[idx] = Number(units[idx].cog) || 0;
  } else if (o.estado === "parada" && o.ruta) {
    markers[idx].setLatLng(o.from);
    if (mismoDestino && trazaBase[idx]) {
      trazaBase[idx] = trazaBase[idx].concat(recorridoPrevio(previa, o.t0));
      actualizarTraza(idx, o.from, null);
    } else if (!trazaBase[idx]) {
      quitarTraza(idx); // sin historia previa en este PC: no hay traza que enseñar
    }
    rumbo[idx] = rumbo[idx] != null ? rumbo[idx] : calculateBearing(o.ruta[0], o.ruta[1]);
  } else if (o.estado === "navegando" && o.ruta && o.dur > 0) {
    if (mismoDestino && trazaBase[idx]) {
      trazaBase[idx] = trazaBase[idx].concat(recorridoPrevio(previa, o.t0));
    } else {
      quitarTraza(idx);
      trazaBase[idx] = [];
    }
    actualizarPosicionOrden(idx, db.ahoraServidor());
    arrancarBucle();
  }
  aplicarRumbo(idx);
  refrescarUI(idx);
}

// Crea una orden: se aplica al instante en este PC y se envía al servidor para los demás.
// o.ruta = lista de L.LatLng (si falta, se usa o.from / o.to).
function emitirOrden(idx, o, evento) {
  if (!units[idx] || !units[idx].id) {
    console.warn("[FARO] La unidad no tiene id; orden no enviada", idx);
    return;
  }
  const redondea = (x) => Math.round(x * 1e5) / 1e5;
  const ruta = o.ruta ? o.ruta.map((p) => [redondea(p.lat), redondea(p.lng)]) : null;
  const from = ruta ? ruta[0] : o.from ? [o.from.lat, o.from.lng] : null;
  const to = ruta ? ruta[ruta.length - 1] : o.to ? [o.to.lat, o.to.lng] : null;
  const row = {
    unit_id: units[idx].id,
    estado: o.estado,
    from_lat: from ? from[0] : null,
    from_lon: from ? from[1] : null,
    to_lat: to ? to[0] : null,
    to_lon: to ? to[1] : null,
    t0_ms: o.t0 != null ? Math.round(o.t0) : null,
    duracion_ms: o.dur != null ? Math.round(o.dur) : null,
    velocidad: o.vel,
    sar_id: o.sarId || null,
    ruta,
  };
  const sig = sigOrden(row);
  (sigsPropias[idx] = sigsPropias[idx] || []).push(sig);
  if (sigsPropias[idx].length > 8) sigsPropias[idx].shift();
  bloqueoHasta[idx] = Date.now() + 4000;
  aplicarFilaOrden(row, true);
  db.guardarOrden(row);

  // Histórico: una fila por cada acción (la registra solo el PC que la realiza).
  const ap = ordenes[idx];
  const orig = originalPositions[idx];
  db.registrarHistorial({
    unit_id: row.unit_id,
    unidad: units[idx].name || null,
    tipo: units[idx].tipo || null,
    evento: evento || "orden",
    estado: row.estado,
    velocidad: row.velocidad,
    t0_ms: row.t0_ms,
    duracion_ms: row.duracion_ms,
    from_lat: row.from_lat,
    from_lon: row.from_lon,
    to_lat: row.to_lat,
    to_lon: row.to_lon,
    orig_lat: orig ? orig.lat : null,
    orig_lon: orig ? orig.lng : null,
    distancia_m: ap && ap.total ? Math.round(ap.total) : null,
    sar_id: row.sar_id,
    sar_numero: row.sar_id && units[idx].sarId != null ? units[idx].sarId : null,
    ruta: row.ruta,
  });
}

function startMoveToLobeira(idx) {
  if (!lobeira || idx === lobeiraIndex || !markers[idx]) return;
  const vel = speedMultipliers[idx] || 1;
  const veniaParado = !!(ordenes[idx] && ordenes[idx].estado === "parada");
  const ruta = calcularRuta(idx, posicionCalculada(idx, db.ahoraServidor()), destinationNearLobeira(idx));
  emitirOrden(idx, {
    estado: "navegando",
    ruta,
    t0: db.ahoraServidor(),
    dur: units[idx].tiempo_a_zona*60*1000 / vel,
    vel,
    sarId: null,
  }, veniaParado ? "reanudar" : "navegar_lobeira");
}

function navigateToSAR(idx) {
  const sarLayer = units[idx].sarLayer;
  if (!sarLayer) {
    setPopupStatus(idx, "No tiene área SAR asignada.");
    return;
  }
  const vel = speedMultipliers[idx] || 1;
  const ruta = calcularRuta(idx, posicionCalculada(idx, db.ahoraServidor()), sarLayer.getBounds().getCenter());
  emitirOrden(idx, {
    estado: "navegando",
    ruta,
    t0: db.ahoraServidor(),
    dur: MOVE_DURATION_MS / vel,
    vel,
    sarId: sarLayer.dbId || null,
  }, "navegar_sar");
  setPopupStatus(idx, `Navegando hacia el Área SAR ${units[idx].sarId}.`);
}

// factor 2 = velocidad x2, factor 0.5 = velocidad /2
function cambiarVelocidad(idx, factor) {
  if (!markers[idx] || idx === lobeiraIndex) return;
  const vel0 = speedMultipliers[idx] || 1;
  const vel1 = vel0 * factor;
  const o = ordenes[idx];
  const ahora = db.ahoraServidor();
  if (o && o.estado === "navegando" && o.ruta && ahora < o.t0 + o.dur) {
    const resta = o.t0 + o.dur - ahora;
    emitirOrden(idx, {
      estado: "navegando",
      ruta: restoRuta(o, ahora),
      t0: ahora,
      dur: Math.max(1000, (resta * vel0) / vel1),
      vel: vel1,
      sarId: o.sarId,
    }, "velocidad");
  } else {
    emitirOrden(idx, o ? { ...o, vel: vel1 } : { estado: "origen", vel: vel1 }, "velocidad");
    setPopupStatus(
      idx,
      `Velocidad preparada: x${vel1}. Al iniciar, el tiempo será ${formatRemaining(MOVE_DURATION_MS / vel1)}.`,
    );
  }
}

function stopTracking(idx) {
  if (!markers[idx] || idx === lobeiraIndex) return;
  const o = ordenes[idx];
  const ahora = db.ahoraServidor();
  if (o && o.estado === "navegando" && o.ruta && ahora < o.t0 + o.dur) {
    emitirOrden(idx, {
      estado: "parada",
      ruta: restoRuta(o, ahora),
      t0: ahora,
      dur: o.dur,
      vel: o.vel,
      sarId: o.sarId,
    }, "parada");
  } else {
    setPopupStatus(idx, "No hay ningún tracking en marcha.");
  }
}

async function recargarOrdenes() {
  const rows = await db.listarOrdenes();
  if (rows) rows.forEach((r) => aplicarFilaOrden(r, false));
}

async function iniciarOrdenes() {
  markers.forEach(
    (m, i) =>
      m &&
      m.on("add", () => {
        aplicarRumbo(i);
        aplicarDistancia(i);
      }),
  );
  map.on("popupopen", () =>
    units.forEach((_, i) => {
      refrescarUI(i);
      aplicarDistancia(i);
    }),
  );
  if (!db.habilitado) return;
  await db.sincronizarReloj();
  setInterval(db.sincronizarReloj, 5 * 60 * 1000);
  db.suscribirOrdenes((evento, row) => {
    if (row && row.unit_id) aplicarFilaOrden(row, false);
  });
  recargarOrdenes();
  setInterval(recargarOrdenes, 30000); // red de seguridad por si se pierde algún evento
}
iniciarOrdenes();