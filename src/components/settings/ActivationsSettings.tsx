/* Configurações → Ativações: liga/desliga as automações da empresa.
   Idêntico nos dois repos. */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/hooks/usePermissions";
import { toast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { getCompanySettings, saveCompanySettings, DEFAULT_SETTINGS, type CompanySettings } from "@/lib/companySettings";

type Item = { key: keyof CompanySettings; title: string; desc: string; dependsOn?: keyof CompanySettings };

const GROUPS: { title: string; items: Item[] }[] = [
  {
    title: "Ordem de serviço",
    items: [
      { key: "notifyCustomerOs", title: "Avisar o cliente no WhatsApp quando a OS muda de status", desc: "Desligado, o sistema nunca manda mensagem automática para o cliente sobre a OS." },
      { key: "osNotifyDefault", title: "Deixar \"avisar o cliente\" já marcado ao mudar o status", desc: "Desligado, a caixa vem desmarcada e você marca só quando quiser avisar.", dependsOn: "notifyCustomerOs" },
      { key: "osAutoNotifyDone", title: "Avisar sozinho quando a OS fica Concluída ou Entregue", desc: "Desligado, nesses status também só avisa se você marcar a caixa.", dependsOn: "notifyCustomerOs" },
      { key: "notifyTechnician", title: "Avisar o técnico no WhatsApp quando ele recebe uma OS", desc: "Mensagem para o técnico na abertura ou transferência da OS." },
      { key: "osChecklistRequired", title: "Só concluir a OS com o checklist completo", desc: "A OS não vai para Concluída, Entregue ou Faturada (nem vira venda) com item obrigatório do checklist sem marcar." },
    ],
  },
  {
    title: "Expedição",
    items: [
      { key: "courierAlert", title: "Mandar WhatsApp ao motoqueiro ao atribuir entrega ou coleta", desc: "Desligado, você copia o link ou a mensagem e manda por fora." },
    ],
  },
];

export default function ActivationsSettings() {
  const { user } = useAuth();
  const perms = usePermissions();
  const canEdit = perms.isAdmin;
  const [draft, setDraft] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [orig, setOrig] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.company_id) return;
    getCompanySettings(user.company_id, true).then((s) => { setDraft(s); setOrig(s); setLoading(false); });
  }, [user?.company_id]);

  const dirty = (Object.keys(draft) as (keyof CompanySettings)[]).some((k) => draft[k] !== orig[k]);

  async function save() {
    if (!user?.company_id) return;
    setSaving(true);
    const { error } = await saveCompanySettings(user.company_id, draft);
    setSaving(false);
    if (error) { toast({ title: "Não foi possível salvar", description: error, variant: "destructive" }); return; }
    setOrig(draft);
    toast({ title: "Ativações salvas", description: "Valem para toda a equipe a partir de agora." });
  }

  if (loading) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>;
  }

  return (
    <div className="max-w-2xl space-y-6">
      <p className="text-sm text-muted-foreground">
        Liga e desliga o que o sistema faz sozinho. Vale para toda a empresa.
        {!canEdit && " Só o administrador pode alterar."}
      </p>
      {GROUPS.map((g) => (
        <section key={g.title} className="rounded-lg border bg-card">
          <h2 className="border-b px-4 py-3 text-sm font-semibold">{g.title}</h2>
          <div className="divide-y">
            {g.items.map((it) => {
              const blocked = !!it.dependsOn && !draft[it.dependsOn];
              return (
                <label key={it.key} className={`flex items-start justify-between gap-4 px-4 py-3 ${blocked ? "opacity-50" : ""}`}>
                  <span>
                    <span className="block text-sm font-medium">{it.title}</span>
                    <span className="block text-xs text-muted-foreground">{it.desc}</span>
                  </span>
                  <Switch
                    checked={draft[it.key] && !blocked}
                    disabled={!canEdit || blocked}
                    onCheckedChange={(v) => setDraft((d) => ({ ...d, [it.key]: v }))}
                  />
                </label>
              );
            })}
          </div>
        </section>
      ))}
      {canEdit && (
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={!dirty || saving} onClick={() => setDraft(orig)}>Desfazer</Button>
          <Button disabled={!dirty || saving} onClick={save}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar
          </Button>
        </div>
      )}
    </div>
  );
}
