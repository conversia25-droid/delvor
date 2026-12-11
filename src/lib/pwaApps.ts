// Os 3 apps instaláveis (Técnico, Vendas, Gestão). É o mesmo sistema: cada app
// é só um manifest próprio (nome, ícone, cor) em public/manifest-<app>.webmanifest
// que abre em /app/<app>. Lá a tela guarda qual app está rodando e manda para
// a tela inicial dele. A troca do manifest no carregamento fica no index.html.

export type PwaAppKey = "tecnico" | "vendas" | "gestao";

export const BRAND = "Delvor";

export const PWA_APPS: Record<PwaAppKey, { name: string; short: string; home: string; color: string; desc: string; items: string[] }> = {
  tecnico: {
    name: `${BRAND} Técnico`, short: "Técnico", home: "/m/orders", color: "#1e8a56",
    desc: "Para quem atende na rua ou na bancada.",
    items: ["Ordens de serviço", "Checklist da OS", "Agenda de visitas"],
  },
  vendas: {
    name: `${BRAND} Vendas`, short: "Vendas", home: "/m/sales", color: "#b35f27",
    desc: "Para quem vende no balcão ou na rua.",
    items: ["Vendas e orçamentos", "Venda nova pelo celular"],
  },
  gestao: {
    name: `${BRAND} Gestão`, short: "Gestão", home: "/dashboard", color: "#541e8a",
    desc: "Para o dono e o gerente acompanharem a empresa.",
    items: ["Painel da empresa", "Financeiro", "Equipe e relatórios"],
  },
};

export const isPwaApp = (k: string | undefined): k is PwaAppKey => !!k && k in PWA_APPS;

export function isStandalone(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true;
}

// sessionStorage (não localStorage): com dois apps instalados no mesmo celular,
// cada janela lembra só o dela.
const KEY = "pwa_app";
export function currentPwaApp(): PwaAppKey | null {
  try {
    const k = sessionStorage.getItem(KEY) || undefined;
    return isPwaApp(k) ? k : null;
  } catch {
    return null;
  }
}
export function setCurrentPwaApp(k: PwaAppKey) {
  try { sessionStorage.setItem(KEY, k); } catch { /* modo privado */ }
}
/** Tela inicial do app que está rodando (null = navegador ou app geral). */
export function pwaHome(): string | null {
  const k = currentPwaApp();
  return k ? PWA_APPS[k].home : null;
}

/** Aponta o <head> para o manifest/ícone do app (o index.html já faz isso ao carregar /app/<app>). */
export function applyPwaHead(k: PwaAppKey) {
  const set = (sel: string, attr: string, val: string, make: () => HTMLElement) => {
    let el = document.head.querySelector(sel) as HTMLElement | null;
    if (!el) { el = make(); document.head.appendChild(el); }
    el.setAttribute(attr, val);
  };
  set('link[rel="manifest"]', "href", `/manifest-${k}.webmanifest`, () => Object.assign(document.createElement("link"), { rel: "manifest" }));
  set('link[rel="apple-touch-icon"]', "href", `/icons/app-${k}-apple-180.png`, () => Object.assign(document.createElement("link"), { rel: "apple-touch-icon" }));
  set('meta[name="apple-mobile-web-app-title"]', "content", PWA_APPS[k].short, () => Object.assign(document.createElement("meta"), { name: "apple-mobile-web-app-title" }));
  set('meta[name="theme-color"]', "content", PWA_APPS[k].color, () => Object.assign(document.createElement("meta"), { name: "theme-color" }));
}
