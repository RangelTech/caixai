import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { paginaSeo, sitemapGesthor } from "../src/seo.js";

const dist = resolve(__dirname, "../../web/dist");
const temDist = existsSync(resolve(dist, "seo.json"));

describe.skipIf(!temDist)("SEO do site do Gesthor", () => {
  it("página inicial leva título, canônico, schema e texto dentro de #raiz", () => {
    const html = paginaSeo(dist, "/")!;
    expect(html).toContain('<link rel="canonical" href="https://gesthor.rangeltech.net/">');
    expect(html).toContain('"@type":"SoftwareApplication"');
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).toMatch(/<div id="raiz"><main id="seo-estatico"><h1>Gesthor/);
    expect(html).toContain('href="/solucoes/food"');
    expect(html).not.toContain('="./');
    expect((html.match(/<title>/g) ?? []).length).toBe(1);
  });
  it("cada ramo vira página própria e entra no sitemap", () => {
    const html = paginaSeo(dist, "/solucoes/mercado")!;
    expect(html).toContain("https://gesthor.rangeltech.net/solucoes/mercado");
    expect(html).toContain("<h1>Gesthor para ");
    expect(paginaSeo(dist, "/solucoes/nao-existe")).toBeNull();
    expect(paginaSeo(dist, "/v1/qualquer")).toBeNull();
    const urls = sitemapGesthor(dist);
    expect(urls.length).toBeGreaterThan(10);
    expect(urls).toContain("https://gesthor.rangeltech.net/solucoes/food");
  });
});
