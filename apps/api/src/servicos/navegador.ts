/**
 * Nome curto do aparelho para "Meus aparelhos" e o aviso de acesso novo (spec 99 §2): "Chrome no Windows", "App Android",
 * "Safari no iPhone". Só lê o User-Agent (e o cabeçalho do app Android); nada de impressão digital do aparelho.
 */
export function aparelhoDe(ua: string | undefined | null, app?: string | undefined | null): string {
  if (app && /^android\//i.test(app)) return "App Android";
  const u = ua ?? "";
  if (!u) return "Aparelho sem nome";
  if (/caixai|gesthor|tauri/i.test(u)) return /windows/i.test(u) ? "Gesthor no Windows" : /mac os/i.test(u) ? "Gesthor no Mac" : "Gesthor instalado";
  const so = /iphone/i.test(u) ? "iPhone" : /ipad/i.test(u) ? "iPad" : /android/i.test(u) ? "Android" : /windows/i.test(u) ? "Windows" : /mac os x|macintosh/i.test(u) ? "Mac" : /linux/i.test(u) ? "Linux" : "";
  const nav = /edg\//i.test(u) ? "Edge" : /opr\/|opera/i.test(u) ? "Opera" : /samsungbrowser/i.test(u) ? "Samsung Internet" : /firefox|fxios/i.test(u) ? "Firefox" : /chrome|crios/i.test(u) ? "Chrome" : /safari/i.test(u) ? "Safari" : "";
  if (nav && so) return `${nav} no ${so}`;
  return nav || so || "Aparelho sem nome";
}
