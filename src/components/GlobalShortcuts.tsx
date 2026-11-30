/* Atalhos de teclado do sistema + foco automático na busca da tela.
   - Ao abrir uma tela de lista no computador, o cursor já vai para a busca
     (campos com o atributo data-page-search).
   - "/" ou Ctrl+K: vai para a busca da tela.
   - Alt + letra: abre as telas mais usadas.
   - "?" mostra a lista de atalhos.
   Atalhos de navegação não disparam com uma janela (diálogo) aberta.
   Idêntico nos dois repos. */
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Keyboard } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Nav = { code: string; key: string; label: string; to: string };

/* Alt+E, Alt+F e Alt+D ficam de fora: o navegador usa (menu e barra de endereço). */
export const NAV_SHORTCUTS: Nav[] = [
  { code: "KeyN", key: "Alt + N", label: "Nova venda", to: "/sales/new" },
  { code: "KeyO", key: "Alt + O", label: "Nova OS", to: "/service-orders/new" },
  { code: "KeyP", key: "Alt + P", label: "PDV (venda rápida)", to: "/pdv" },
  { code: "KeyC", key: "Alt + C", label: "Clientes", to: "/customers" },
  { code: "KeyI", key: "Alt + I", label: "Produtos", to: "/products" },
  { code: "KeyS", key: "Alt + S", label: "Serviços", to: "/services" },
  { code: "KeyV", key: "Alt + V", label: "Vendas", to: "/sales" },
  { code: "KeyR", key: "Alt + R", label: "Contas a receber", to: "/financeiro/receber" },
  { code: "KeyX", key: "Alt + X", label: "Expedição", to: "/expedicao" },
  { code: "KeyW", key: "Alt + W", label: "Chat (WhatsApp)", to: "/chat" },
];

const OTHER_SHORTCUTS: { key: string; label: string }[] = [
  { key: "/  ou  Ctrl + K", label: "Ir para a busca da tela" },
  { key: "F1  ou  ?", label: "Mostrar esta lista" },
  { key: "Esc", label: "Fechar janela / limpar busca" },
  { key: "F4 · F6", label: "PDV: venda rápida · venda completa" },
  { key: "Alt + 1 · Alt + 2", label: "Adicionar item: Produtos · Serviços" },
  { key: "↑ ↓ e Enter", label: "Adicionar item: escolher da lista" },
];

/* Venda (completa e rápida): mesmo mapa, como PDV de mercado. */
const SALE_SHORTCUTS: { key: string; label: string }[] = [
  { key: "F2", label: "Adicionar item / buscar produto" },
  { key: "F3", label: "Cliente" },
  { key: "F7", label: "Desconto" },
  { key: "F8", label: "Forma de pagamento" },
  { key: "F9", label: "Faturar / finalizar" },
  { key: "F10", label: "Salvar (ou Ctrl + S)" },
  { key: "Ctrl + P", label: "Imprimir" },
];

const isTyping = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable);
const dialogOpen = () => !!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');
/** Computador (mouse e tela larga): no celular o foco automático abriria o teclado sem pedir. */
const isDesktop = () => typeof window !== "undefined" && window.matchMedia("(pointer: fine) and (min-width: 1024px)").matches;

function focusPageSearch(select = false) {
  const el = document.querySelector<HTMLInputElement>("input[data-page-search]");
  if (!el || el.disabled || el.offsetParent === null) return false;
  el.focus();
  if (select) el.select();
  return true;
}

export default function GlobalShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();
  const [helpOpen, setHelpOpen] = useState(false);

  // Abriu uma tela: cursor direto na busca (só no computador e se nada já estiver focado).
  useEffect(() => {
    if (!isDesktop()) return;
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (isTyping(document.activeElement) || dialogOpen() || focusPageSearch() || tries > 15) clearInterval(t);
    }, 120);
    return () => clearInterval(t);
  }, [location.pathname]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = isTyping(document.activeElement);

      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const nav = NAV_SHORTCUTS.find((n) => n.code === e.code);
        if (nav && !dialogOpen()) {
          e.preventDefault();
          if (location.pathname !== nav.to) navigate(nav.to);
          else focusPageSearch(true);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK" && !dialogOpen()) {
        if (focusPageSearch(true)) e.preventDefault();
        return;
      }
      if (e.key === "F1") {
        e.preventDefault();
        if (!dialogOpen()) setHelpOpen(true);
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/" && !dialogOpen()) {
        if (focusPageSearch(true)) e.preventDefault();
      } else if (e.key === "?" && !dialogOpen()) {
        e.preventDefault();
        setHelpOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, location.pathname]);

  return (
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Keyboard className="h-5 w-5 text-primary" /> Atalhos de teclado</DialogTitle>
          <DialogDescription>Funcionam no computador. Aperte F1 (ou ?) a qualquer momento para ver esta lista.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Abrir telas</h3>
            <ul className="space-y-1 text-sm">
              {NAV_SHORTCUTS.map((n) => (
                <li key={n.code} className="flex items-center justify-between gap-3">
                  <span>{n.label}</span>
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">{n.key}</kbd>
                </li>
              ))}
            </ul>
          </section>
          <section className="sm:col-span-2">
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Na venda (completa e rápida)</h3>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              {SALE_SHORTCUTS.map((o) => (
                <li key={o.key} className="flex flex-col">
                  <kbd className="w-fit rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">{o.key}</kbd>
                  <span className="text-xs text-muted-foreground">{o.label}</span>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Na tela</h3>
            <ul className="space-y-1.5 text-sm">
              {OTHER_SHORTCUTS.map((o) => (
                <li key={o.key} className="flex flex-col">
                  <kbd className="w-fit rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">{o.key}</kbd>
                  <span className="text-xs text-muted-foreground">{o.label}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
