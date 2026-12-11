import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Check, Copy, Download, MessageCircle, MoreVertical, Share } from "lucide-react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { BRAND, PWA_APPS, applyPwaHead, isPwaApp, isStandalone, setCurrentPwaApp, type PwaAppKey } from "@/lib/pwaApps";

/**
 * /app            → os 3 apps, com link para cada um
 * /app/<app>      → instalar aquele app (o link que o dono manda para a equipe)
 * Aberto pelo ícone instalado, /app/<app> só guarda qual é o app e vai para a tela dele.
 */

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export default function AppInstall() {
  const { app } = useParams<{ app: string }>();
  const navigate = useNavigate();
  const key: PwaAppKey | null = isPwaApp(app) ? app : null;
  const opening = !!key && isStandalone();

  const [prompt, setPrompt] = useState<any>(() => (window as any).__installPrompt ?? null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (!key) return;
    if (opening) {
      setCurrentPwaApp(key);
      navigate(PWA_APPS[key].home, { replace: true });
      return;
    }
    applyPwaHead(key);
    document.title = `Instalar ${PWA_APPS[key].name}`;
  }, [key, opening]);

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); (window as any).__installPrompt = e; setPrompt(e); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (opening) return null;

  if (!key) {
    return (
      <Page>
        <h1 className="text-xl font-semibold">Apps do {BRAND} para celular</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Cada pessoa instala o app da função dela. Quem faz mais de uma coisa pode instalar mais de um.
        </p>
        <div className="mt-5 space-y-3">
          {(Object.keys(PWA_APPS) as PwaAppKey[]).map((k) => (
            // <a> e não <Link>: a página precisa recarregar para o celular ler o manifest do app
            <a key={k} href={`/app/${k}`} className="flex items-center gap-4 rounded-xl border bg-card p-4 transition hover:border-foreground/30">
              <img src={`/icons/app-${k}-maskable-192.png`} alt="" className="h-14 w-14 rounded-2xl" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{PWA_APPS[k].name}</div>
                <div className="text-xs text-muted-foreground">{PWA_APPS[k].items.join(" · ")}</div>
              </div>
              <Download className="h-4 w-4 text-muted-foreground" />
            </a>
          ))}
        </div>
      </Page>
    );
  }

  const a = PWA_APPS[key];
  const link = `${window.location.origin}/app/${key}`;
  async function install() {
    if (!prompt) return;
    prompt.prompt();
    const choice = await prompt.userChoice.catch(() => null);
    if (choice?.outcome === "accepted") setInstalled(true);
    (window as any).__installPrompt = null;
    setPrompt(null);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: "Link copiado", description: "Mande para a pessoa abrir no celular." });
    } catch {
      toast({ title: "Não deu para copiar", description: link });
    }
  }

  return (
    <Page>
      <div className="flex items-center gap-4">
        <img src={`/icons/app-${key}-maskable-192.png`} alt="" className="h-16 w-16 rounded-2xl shadow-sm" />
        <div>
          <h1 className="text-xl font-semibold">{a.name}</h1>
          <p className="text-sm text-muted-foreground">{a.desc}</p>
        </div>
      </div>
      <ul className="mt-4 space-y-1.5 text-sm">
        {a.items.map((it) => (
          <li key={it} className="flex items-center gap-2"><Check className="h-4 w-4" style={{ color: a.color }} /> {it}</li>
        ))}
      </ul>

      <div className="mt-6 rounded-xl border bg-card p-4">
        {installed ? (
          <p className="text-sm">Pronto. Abra pelo ícone <strong>{a.short}</strong> na tela do celular e entre com seu login.</p>
        ) : prompt ? (
          <Button className="w-full text-white hover:opacity-90" style={{ backgroundColor: a.color }} onClick={install}>
            <Download className="mr-2 h-4 w-4" /> Instalar {a.name}
          </Button>
        ) : isIOS() ? (
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>Abra este link no <strong>Safari</strong>.</li>
            <li>Toque em <Share className="inline h-4 w-4 align-text-bottom" /> <strong>Compartilhar</strong>.</li>
            <li>Toque em <strong>Adicionar à Tela de Início</strong> e em <strong>Adicionar</strong>.</li>
          </ol>
        ) : (
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>Abra este link no <strong>Chrome</strong> do celular.</li>
            <li>Toque no menu <MoreVertical className="inline h-4 w-4 align-text-bottom" /> no canto de cima.</li>
            <li>Toque em <strong>Instalar app</strong> (ou <strong>Adicionar à tela inicial</strong>).</li>
          </ol>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={copy}><Copy className="mr-2 h-4 w-4" /> Copiar link</Button>
        <Button variant="outline" size="sm" asChild>
          <a href={`https://wa.me/?text=${encodeURIComponent(`Instale o app ${a.name}: ${link}`)}`} target="_blank" rel="noreferrer">
            <MessageCircle className="mr-2 h-4 w-4" /> Mandar no WhatsApp
          </a>
        </Button>
        <Button variant="ghost" size="sm" asChild><a href="/app">Ver os outros apps</a></Button>
      </div>
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background px-4 py-8" style={{ paddingTop: "calc(2rem + env(safe-area-inset-top, 0))" }}>
      <div className="mx-auto max-w-md">{children}</div>
    </div>
  );
}
