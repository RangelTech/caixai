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
      // CEP: ponto da rua/região do CEP (BrasilAPI)
      let pCep: Ponto | null = null;
      let cidade = c.cidade ?? null;
      let uf = c.uf ?? null;
      let bairro: string | null = null;
      let ruaCep: string | null = null;
      if (cep.length === 8) {
        const j = (await pedir(`https://brasilapi.com.br/api/cep/v2/${cep}`)) as { city?: string; state?: string; neighborhood?: string; street?: string; location?: { coordinates?: { latitude?: string; longitude?: string } } } | null;
        const co = j?.location?.coordinates;
        if (co?.latitude && co.longitude) pCep = { lat: Number(co.latitude), lng: Number(co.longitude) };
        cidade ??= j?.city ?? null;
        uf ??= j?.state ?? null;
        bairro = j?.neighborhood ?? null;
        ruaCep = j?.street ?? null;
      }
      // o ponto do CEP costuma ser o do bairro; a rua (com o bairro, porque "Rua 5" existe em vários) é mais precisa,
      // mas só vale se cair perto do CEP (rua digitada errada acha outro lugar)
      const buscarRua = async (rua: string) => {
        const q = [rua, bairro, cidade, uf, "Brasil"].filter(Boolean).join(", ");
        const j = (await pedir(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`)) as { lat: string; lon: string }[] | null;
        return j?.[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
      };
      const perto = (x: Ponto | null) => !!x && (!pCep || distanciaMetros(x, pCep) <= 3000);
      let pRua: Ponto | null = null;
      if (c.endereco && cidade) pRua = await buscarRua(c.endereco);
      if (!perto(pRua) && ruaCep && cidade) pRua = await buscarRua(ruaCep);
      p = perto(pRua) ? pRua : (pCep ?? pRua);
    } catch {
      p = null;
    }
    if (p && (!Number.isFinite(p.lat) || !Number.isFinite(p.lng))) p = null;
    cache.set(chave, p);
    return p;
  };
}
