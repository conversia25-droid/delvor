import { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, CircleDashed, FileUp, Loader2, ShoppingCart, Package, Users, Upload } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  parseClientes, parseProdutos, parseVendas, estimateDates,
  type NexCliente, type NexProduto, type NexVenda,
} from "@/lib/nexParser";

/**
 * Importa (só acrescenta) o backup do NEX numa empresa. Os arquivos .nx1 são
 * lidos aqui no navegador; o banco (função nex_import, SQL 80) decide o que é
 * novo. "Conferir" roda tudo em modo simulação: nada é gravado até "Importar".
 */

type Kind = "clientes" | "produtos" | "vendas";
interface Status {
  company_name: string | null;
  customers: number; customers_nex: number; products: number; categories: number;
  sales_nex: number; sales_nex_hidden: number;
  codigo_min: number | null; codigo_max: number | null; date_min: string | null; date_max: string | null;
}
interface Result { recebidos: number; novos: number; categorias_novas: number; total: number; amostra: string[] }
interface Parsed { clientes: NexCliente[] | null; produtos: NexProduto[] | null; vendas: NexVenda[] | null }

const FILES = [
  { key: "cliente", file: "cliente.nx1", label: "Cliente.nx1", what: "clientes" },
  { key: "produto", file: "produto.nx1", label: "Produto.nx1", what: "produtos e preços" },
  { key: "tran", file: "tran.nx1", label: "Tran.nx1", what: "vendas" },
] as const;
type FileKey = typeof FILES[number]["key"];

const CHUNK = 2000;
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (iso: string | null) => (iso ? new Date(`${iso}T12:00`).toLocaleDateString("pt-BR") : "—");
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const cats = (n: number) => `${n} ${n === 1 ? "categoria nova" : "categorias novas"}`;
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export default function MasterNexImport() {
  const { companyId } = useParams<{ companyId: string }>();
  const [status, setStatus] = useState<Status | null>(null);
  const [statusErr, setStatusErr] = useState("");
  const [files, setFiles] = useState<Partial<Record<FileKey, File>>>({});
  const [backupDate, setBackupDate] = useState(isoDay(new Date()));
  const [firstSale, setFirstSale] = useState("");
  const [busy, setBusy] = useState<{ label: string; pct: number } | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [preview, setPreview] = useState<Partial<Record<Kind, Result>> | null>(null);
  const [done, setDone] = useState<Partial<Record<Kind, Result>> | null>(null);
  const [confirm, setConfirm] = useState(false);

  async function loadStatus() {
    if (!companyId) return;
    const { data, error } = await (supabase as any).rpc("nex_import_status", { p_company: companyId });
    if (error) {
      setStatusErr(/nex_import_status|PGRST202|could not find/i.test(`${error.code} ${error.message}`)
        ? "Falta rodar no Supabase o SQL docs/sql/importar-nex-2026-12-09.sql."
        : error.message);
      return;
    }
    setStatusErr("");
    setStatus(data as Status);
  }
  useEffect(() => { loadStatus(); }, [companyId]);

  const hasHistory = !!status && status.sales_nex > 0 && status.codigo_max != null;
  useEffect(() => {
    // sem importação anterior: começa 5 anos antes do backup (dá pra mudar)
    if (!firstSale && backupDate) setFirstSale(`${Number(backupDate.slice(0, 4)) - 5}${backupDate.slice(4)}`);
  }, [backupDate]);

  function pickFiles(list: FileList | null) {
    if (!list) return;
    const next: Partial<Record<FileKey, File>> = {};
    let newest = 0;
    for (const f of Array.from(list)) {
      const def = FILES.find((x) => x.file === f.name.toLowerCase());
      if (!def) continue;
      next[def.key] = f;
      newest = Math.max(newest, f.lastModified);
    }
    setFiles(next);
    setParsed(null); setPreview(null); setDone(null);
    if (newest) setBackupDate(isoDay(new Date(newest)));
  }

  const vendaRows = useMemo(() => {
    if (!parsed?.vendas?.length || !backupDate) return [];
    const dates = estimateDates(
      parsed.vendas.map((v) => v.codigo),
      { codigoMin: status?.codigo_min ?? null, codigoMax: status?.codigo_max ?? null, dateMin: status?.date_min ?? null, dateMax: status?.date_max ?? null },
      backupDate, firstSale || backupDate,
    );
    return parsed.vendas.map((v) => ({ codigo: v.codigo, customer: v.customer, total: v.total, issue_date: dates.get(v.codigo)! }));
  }, [parsed, status, backupDate, firstSale]);

  async function send(kind: Kind, rows: any[], dry: boolean, label: string): Promise<Result> {
    const acc: Result = { recebidos: 0, novos: 0, categorias_novas: 0, total: 0, amostra: [] };
    const parts = chunks(rows, CHUNK);
    for (let i = 0; i < parts.length; i++) {
      setBusy({ label: `${label} (${i + 1}/${parts.length})`, pct: (i / parts.length) * 100 });
      const { data, error } = await (supabase as any).rpc("nex_import", { p_company: companyId, p_kind: kind, p_rows: parts[i], p_dry: dry });
      if (error) throw new Error(`${kind}: ${error.message}`);
      acc.recebidos += data.recebidos; acc.novos += data.novos; acc.categorias_novas += data.categorias_novas;
      acc.total += Number(data.total || 0);
      if (acc.amostra.length < 40) acc.amostra.push(...(data.amostra || []));
    }
    return acc;
  }

  async function runAll(dry: boolean, p: Parsed): Promise<Partial<Record<Kind, Result>>> {
    const out: Partial<Record<Kind, Result>> = {};
    const verb = dry ? "Conferindo" : "Gravando";
    // ordem importa: venda procura o cliente pelo nome
    if (p.clientes?.length) out.clientes = await send("clientes", p.clientes, dry, `${verb} clientes`);
    if (p.produtos?.length) out.produtos = await send("produtos", p.produtos, dry, `${verb} produtos`);
    if (vendaRowsFor(p).length) out.vendas = await send("vendas", vendaRowsFor(p), dry, `${verb} vendas`);
    return out;
  }
  // useMemo ainda não viu o "parsed" novo logo depois de ler: calcula direto nesse caso
  function vendaRowsFor(p: Parsed) {
    if (p === parsed) return vendaRows;
    if (!p.vendas?.length) return [];
    const dates = estimateDates(p.vendas.map((v) => v.codigo),
      { codigoMin: status?.codigo_min ?? null, codigoMax: status?.codigo_max ?? null, dateMin: status?.date_min ?? null, dateMax: status?.date_max ?? null },
      backupDate, firstSale || backupDate);
    return p.vendas.map((v) => ({ codigo: v.codigo, customer: v.customer, total: v.total, issue_date: dates.get(v.codigo)! }));
  }

  async function readAndCheck() {
    setDone(null); setPreview(null);
    try {
      const buf = async (f?: File) => (f ? new Uint8Array(await f.arrayBuffer()) : null);
      setBusy({ label: "Lendo clientes", pct: 5 });
      const cb = await buf(files.cliente);
      const clientes = cb ? parseClientes(cb) : null;
      setBusy({ label: "Lendo produtos", pct: 15 });
      await new Promise((r) => setTimeout(r, 0));
      const pb = await buf(files.produto);
      const produtos = pb ? parseProdutos(pb) : null;
      let vendas: NexVenda[] | null = null;
      if (files.tran) {
        setBusy({ label: "Lendo vendas", pct: 25 });
        const tb = await buf(files.tran);
        vendas = await parseVendas(tb!, (clientes || []).map((c) => c.name), (x) => setBusy({ label: "Lendo vendas", pct: 25 + x * 50 }));
      }
      const p: Parsed = { clientes, produtos, vendas };
      setParsed(p);
      setPreview(await runAll(true, p));
    } catch (e: any) {
      toast({ title: "Não deu para ler/conferir", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function importNow() {
    if (!parsed) return;
    setConfirm(false);
    try {
      const r = await runAll(false, parsed);
      setDone(r);
      setPreview(null);
      toast({ title: "Importação concluída", description: `${r.clientes?.novos ?? 0} clientes, ${r.produtos?.novos ?? 0} produtos e ${r.vendas?.novos ?? 0} vendas.` });
      loadStatus();
    } catch (e: any) {
      toast({ title: "A importação parou no meio", description: `${e?.message || e}. O que já entrou fica; rode de novo que ele continua sem duplicar.`, variant: "destructive" });
      loadStatus();
    } finally {
      setBusy(null);
    }
  }

  const totalNovos = (preview?.clientes?.novos ?? 0) + (preview?.produtos?.novos ?? 0) + (preview?.vendas?.novos ?? 0);
  const datesRange = useMemo(() => {
    if (!vendaRows.length) return null;
    const ds = vendaRows.map((v) => v.issue_date).sort();
    return [ds[0], ds[ds.length - 1]] as const;
  }, [vendaRows]);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to="/master/empresas"><ArrowLeft className="mr-2 h-4 w-4" /> Voltar</Link>
        </Button>
        <div>
          <p className="text-sm uppercase tracking-[0.2em] text-blue-300">Importar do NEX</p>
          <h1 className="mt-1 text-2xl font-semibold text-white">{status?.company_name || "Empresa"}</h1>
        </div>
      </div>

      {statusErr && (
        <Card className="border-amber-500/40 bg-amber-500/10 text-amber-200">
          <CardContent className="py-4 text-sm">{statusErr}</CardContent>
        </Card>
      )}

      {status && (
        <Card className="border-slate-800 bg-slate-900 text-slate-100">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Como está hoje no sistema</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline" className="border-slate-700 text-slate-300">{status.customers} clientes ({status.customers_nex} vieram do NEX)</Badge>
            <Badge variant="outline" className="border-slate-700 text-slate-300">{status.products} produtos · {status.categories} categorias</Badge>
            <Badge variant="outline" className="border-slate-700 text-slate-300">
              {status.sales_nex} vendas do NEX
              {hasHistory && ` · nº ${status.codigo_min} a ${status.codigo_max} · ${br(status.date_min)} a ${br(status.date_max)}`}
            </Badge>
            {status.sales_nex_hidden > 0 && (
              <Badge variant="outline" className="border-slate-700 text-slate-400">{status.sales_nex_hidden} escondidas pelo Arquivo</Badge>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="border-slate-800 bg-slate-900 text-slate-100">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileUp className="h-4 w-4 text-blue-300" /> Arquivos do backup</CardTitle>
          <CardDescription className="text-slate-400">
            Abra a pasta do backup do NEX (ex.: <span className="font-mono">20260526_0117</span>) e selecione os três arquivos juntos.
            Eles são lidos aqui no navegador; nada é enviado antes de você clicar em Importar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Input type="file" multiple accept=".nx1" disabled={!!busy || !!statusErr}
            onChange={(e) => pickFiles(e.target.files)}
            className="border-slate-700 bg-slate-950 file:text-slate-200" />
          <div className="grid gap-2 sm:grid-cols-3">
            {FILES.map((f) => (
              <div key={f.key} className="flex items-center gap-2 rounded-lg border border-slate-800 px-3 py-2 text-sm">
                {files[f.key] ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <CircleDashed className="h-4 w-4 text-slate-600" />}
                <div className="min-w-0">
                  <div className="font-mono text-slate-200">{f.label}</div>
                  <div className="text-[11px] text-slate-500">
                    {files[f.key] ? `${(files[f.key]!.size / 1048576).toFixed(1)} MB · ${f.what}` : `sem ${f.what}`}
                  </div>
                </div>
              </div>
            ))}
          </div>
          {files.tran && !files.cliente && (
            <p className="text-xs text-amber-300">Sem o Cliente.nx1 as vendas não acham o cliente e vão todas para CONSUMIDOR FINAL.</p>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="text-xs uppercase tracking-wider text-slate-400">Data do backup</label>
              <Input type="date" value={backupDate} onChange={(e) => setBackupDate(e.target.value)} disabled={!!busy}
                className="mt-1 border-slate-700 bg-slate-950" />
              <p className="mt-1 text-[11px] text-slate-500">Veio da data dos arquivos. A última venda nova fica com esta data.</p>
            </div>
            {!hasHistory && (
              <div>
                <label className="text-xs uppercase tracking-wider text-slate-400">Primeira venda no NEX (aprox.)</label>
                <Input type="date" value={firstSale} onChange={(e) => setFirstSale(e.target.value)} disabled={!!busy}
                  className="mt-1 border-slate-700 bg-slate-950" />
                <p className="mt-1 text-[11px] text-slate-500">A venda nº 1 fica com esta data; as outras se espalham até o backup.</p>
              </div>
            )}
          </div>

          {busy && (
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" /> {busy.label}…</div>
              <Progress value={busy.pct} className="h-1.5" />
            </div>
          )}

          <Button onClick={readAndCheck} disabled={!!busy || !!statusErr || !Object.keys(files).length}>
            <FileUp className="mr-2 h-4 w-4" /> Ler e conferir
          </Button>
        </CardContent>
      </Card>

      {preview && parsed && (
        <Card className="border-slate-800 bg-slate-900 text-slate-100">
          <CardHeader>
            <CardTitle className="text-base">O que vai entrar</CardTitle>
            <CardDescription className="text-slate-400">
              Só acrescenta: o que já existe no sistema não é alterado (nem preço). Dá para importar o mesmo backup de novo sem duplicar.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {parsed.clientes && preview.clientes && (
              <Row icon={Users} title="Clientes" read={`${parsed.clientes.length} lidos no backup`}
                result={`${preview.clientes.novos} novos`} sample={preview.clientes.amostra} more={preview.clientes.novos} />
            )}
            {parsed.produtos && preview.produtos && (
              <Row icon={Package} title="Produtos"
                read={`${parsed.produtos.length} lidos · ${parsed.produtos.filter((p) => p.sale_price > 0).length} com preço`}
                result={`${preview.produtos.novos} novos${preview.produtos.categorias_novas ? ` · ${cats(preview.produtos.categorias_novas)}` : ""}`}
                sample={preview.produtos.amostra} more={preview.produtos.novos} />
            )}
            {parsed.vendas && preview.vendas && (
              <Row icon={ShoppingCart} title="Vendas"
                read={`${parsed.vendas.length} lidas · ${parsed.vendas.filter((v) => v.customer).length} com cliente · ${parsed.vendas.filter((v) => v.total > 0).length} com valor`}
                result={`${preview.vendas.novos} novas · ${brl(preview.vendas.total)}`}
                note={[
                  datesRange && `Datas estimadas pelo número da venda (${br(datesRange[0])} a ${br(datesRange[1])}); o NEX não deixa ler a data real.`,
                  "Venda sem valor legível entra com R$ 0.",
                  (status?.sales_nex_hidden ?? 0) > 0 && "O histórico do NEX desta empresa está escondido pelo Arquivo: as novas entram escondidas também.",
                ].filter(Boolean).join(" ")} />
            )}
            <Button onClick={() => setConfirm(true)} disabled={!!busy || totalNovos === 0}
              className="bg-blue-600 text-white hover:bg-blue-700">
              <Upload className="mr-2 h-4 w-4" /> {totalNovos === 0 ? "Nada novo para importar" : "Importar"}
            </Button>
          </CardContent>
        </Card>
      )}

      {done && (
        <Card className="border-emerald-500/40 bg-emerald-500/10 text-emerald-100">
          <CardContent className="py-4 text-sm">
            Importado: <strong>{done.clientes?.novos ?? 0}</strong> clientes, <strong>{done.produtos?.novos ?? 0}</strong> produtos
            {done.produtos?.categorias_novas ? ` (${cats(done.produtos.categorias_novas)})` : ""} e{" "}
            <strong>{done.vendas?.novos ?? 0}</strong> vendas{done.vendas ? ` (${brl(done.vendas.total)})` : ""}.
          </CardContent>
        </Card>
      )}

      <AlertDialog open={confirm} onOpenChange={(o) => !o && setConfirm(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Importar para {status?.company_name || "esta empresa"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Entram {preview?.clientes?.novos ?? 0} clientes, {preview?.produtos?.novos ?? 0} produtos e {preview?.vendas?.novos ?? 0} vendas.
              Nada que já existe é alterado. Para desfazer depois, só apagando à mão.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={importNow}>Importar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Row({ icon: Icon, title, read, result, sample, more, note }: {
  icon: typeof Users; title: string; read: string; result: string; sample?: string[]; more?: number; note?: string;
}) {
  const shown = (sample || []).slice(0, 12);
  return (
    <div className="rounded-xl border border-slate-800 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Icon className="h-4 w-4 text-blue-300" />
        <span className="font-medium">{title}</span>
        <span className="text-xs text-slate-500">{read}</span>
        <span className="ml-auto text-sm font-semibold text-amber-300">{result}</span>
      </div>
      {shown.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {shown.map((s) => <Badge key={s} variant="outline" className="border-slate-700 font-normal text-slate-300">{s}</Badge>)}
          {(more ?? 0) > shown.length && <span className="text-xs text-slate-500">e mais {(more ?? 0) - shown.length}</span>}
        </div>
      )}
      {note && <p className="mt-2 text-[11px] text-slate-500">{note}</p>}
    </div>
  );
}
