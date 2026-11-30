import BrandLogo from "@/components/BrandLogo";

type FullPageLoaderProps = {
  /** Só aparece se a carga demorar (mais de ~2,5 s), para tranquilizar. */
  label?: string;
};

/**
 * Tela de abertura (sessão / transição de rota): marca com respiração suave e
 * uma barrinha correndo. Fica invisível nos primeiros 200 ms, para não piscar
 * quando a carga é rápida. Respeita "reduzir movimento" do sistema.
 */
export default function FullPageLoader({ label = "Carregando..." }: FullPageLoaderProps) {
  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-background" role="status" aria-live="polite" aria-label={label}>
      <style>{`
        @keyframes fpl-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes fpl-breathe { 0%, 100% { transform: scale(1); opacity: .95; } 50% { transform: scale(1.04); opacity: 1; } }
        @keyframes fpl-bar { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
        .fpl-wrap { opacity: 0; animation: fpl-in .35s ease-out .2s forwards; }
        .fpl-logo { animation: fpl-breathe 2.4s ease-in-out infinite; }
        .fpl-bar { animation: fpl-bar 1.1s cubic-bezier(.4,0,.2,1) infinite; }
        .fpl-late { opacity: 0; animation: fpl-in .4s ease-out 2.5s forwards; }
        @media (prefers-reduced-motion: reduce) {
          .fpl-wrap, .fpl-late { animation: none; opacity: 1; }
          .fpl-logo, .fpl-bar { animation: none; }
        }
      `}</style>
      <div className="fpl-wrap flex flex-col items-center gap-5">
        <div className="fpl-logo">
          <BrandLogo variant="mark" size={2.75} />
        </div>
        <div className="relative h-[3px] w-28 overflow-hidden rounded-full bg-muted">
          <div className="fpl-bar absolute inset-y-0 left-0 w-2/5 rounded-full bg-primary" />
        </div>
        <div className="fpl-late text-xs text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}
