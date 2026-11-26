import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import "./estilo.css";

createRoot(document.getElementById("raiz")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// PWA (força de vendas no celular): só em produção e fora do app instalado
if (import.meta.env.PROD && "serviceWorker" in navigator && !location.hostname.startsWith("127.")) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("./sw.js"));
}
