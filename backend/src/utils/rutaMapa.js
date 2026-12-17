// Distancia, tiempo y trazado por calles entre dos puntos { lat, lng }, con Google
// Routes (la clave vive solo aqui, como en geocodificacion.controller.js). Sin
// trafico: es la tarifa basica. Si Google falla o no hay clave, linea recta.

const FACTOR_CALLES = 1.3;
const KMH_APROX = 25;

const rad = (g) => (g * Math.PI) / 180;
function metrosEntre(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

const aKm = (metros) => Math.round(metros / 100) / 10;

// Formato "encoded polyline" de Google -> [[lat, lng], ...].
function decodificarTrazo(texto) {
  const puntos = [];
  let [i, lat, lng] = [0, 0, 0];
  const leer = () => {
    let [valor, desplazar, byte] = [0, 0, 0];
    do {
      byte = texto.charCodeAt(i++) - 63;
      valor |= (byte & 31) << desplazar;
      desplazar += 5;
    } while (byte >= 32);
    return valor & 1 ? ~(valor >> 1) : valor >> 1;
  };
  while (i < texto.length) {
    lat += leer();
    lng += leer();
    puntos.push([lat / 1e5, lng / 1e5]);
  }
  return puntos;
}

async function rutaEntre(origen, destino) {
  const clave = process.env.MAPKEY;
  const punto = (p) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  try {
    if (!clave) throw new Error('falta MAPKEY');
    const resp = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': clave,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({ origin: punto(origen), destination: punto(destino), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE' }),
      signal: AbortSignal.timeout(4000),
    });
    const data = await resp.json();
    const r = data.routes?.[0];
    if (!r?.duration) throw new Error(data.error?.status || 'sin ruta');
    return {
      km: aKm(r.distanceMeters || 0),
      minutos: Math.max(1, Math.round(parseFloat(r.duration) / 60)),
      aprox: false,
      trazo: decodificarTrazo(r.polyline?.encodedPolyline || ''),
    };
  } catch (err) {
    console.error('Ruta en linea recta:', err.message);
    const metros = metrosEntre(origen, destino) * FACTOR_CALLES;
    return { km: aKm(metros), minutos: Math.max(1, Math.round((metros / 1000 / KMH_APROX) * 60)), aprox: true, trazo: null };
  }
}

module.exports = { metrosEntre, decodificarTrazo, rutaEntre };
