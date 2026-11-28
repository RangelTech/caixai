/**
 * Onde fica um endereço (latitude e longitude) para a taxa de entrega por distância.
 * Primeiro o endereço completo no OpenStreetMap (Nominatim, preciso na rua); senão o CEP na BrasilAPI.
 * Gratuito e sem chave; guarda em memória para não perguntar duas vezes o mesmo endereço.
 */
export interface Ponto {
  lat: number;
  lng: number;
}
export interface ConsultaGeo {
  cep?: string | null;
  endereco?: string | null;
  cidade?: string | null;
  uf?: string | null;
}
export type Geocodificador = (c: ConsultaGeo) => Promise<Ponto | null>;

/** Distância em linha reta entre dois pontos, em metros (fórmula de haversine). */
export function distanciaMetros(a: Ponto, b: Ponto): number {
  const R = 6_371_000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Pelas ruas é mais longe que em linha reta: fator típico de cidade. */
export const FATOR_RUA = 1.3;

/** Taxa pela faixa de distância (faixas em ordem de km). Fora da última faixa = não entrega (null). */
export function taxaPorDistancia(metros: number, faixas: readonly { ate_km: number; taxa: number }[]): number | null {
  const km = (metros * FATOR_RUA) / 1000;
  const f = [...faixas].sort((x, y) => x.ate_km - y.ate_km).find((x) => km <= x.ate_km);
  return f ? f.taxa : null;
}

export function geocodificadorPadrao(f: typeof fetch = fetch): Geocodificador {
  const cache = new Map<string, Ponto | null>();
  const pedir = async (url: string) => {
    const r = await f(url, { headers: { "user-agent": "caixai/1.0 (erp; contato: suporte)", accept: "application/json" }, signal: AbortSignal.timeout(6000) });
    return r.ok ? ((await r.json()) as unknown) : null;
  };
  return async (c) => {
    const cep = (c.cep ?? "").replace(/\D/g, "");
    const chave = `${cep}|${(c.endereco ?? "").toLowerCase()}|${(c.cidade ?? "").toLowerCase()}|${c.uf ?? ""}`;
    if (cache.has(chave)) return cache.get(chave)!;
    let p: Ponto | null = null;
    try {
      if (c.endereco && (c.cidade || cep)) {
        const q = [c.endereco, c.cidade, c.uf, "Brasil"].filter(Boolean).join(", ");
        const j = (await pedir(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`)) as { lat: string; lon: string }[] | null;
        if (j?.[0]) p = { lat: Number(j[0].lat), lng: Number(j[0].lon) };
      }
      if (!p && cep.length === 8) {
        const j = (await pedir(`https://brasilapi.com.br/api/cep/v2/${cep}`)) as { location?: { coordinates?: { latitude?: string; longitude?: string } } } | null;
        const co = j?.location?.coordinates;
        if (co?.latitude && co.longitude) p = { lat: Number(co.latitude), lng: Number(co.longitude) };
      }
    } catch {
      p = null;
    }
    if (p && (!Number.isFinite(p.lat) || !Number.isFinite(p.lng))) p = null;
    cache.set(chave, p);
    return p;
  };
}
