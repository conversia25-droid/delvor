// Leitor do backup do NEX (arquivos .nx1, banco NexusDB v4).
//
// O formato é fechado: não há documentação. Esta é a mesma leitura "por
// padrão de bytes" que importou o Charles em 29/05/2026 (scripts Python em
// MeuEscritorio/projetos/Import-Charles), portada para rodar no navegador.
// Diferenças de propósito em relação aos scripts:
// * clientes: o script só achava código até 255 (lia 1 byte do id); aqui lê os 4;
// * categoria de produto não pode ter número (antes "AI1002" virava categoria);
// * venda repetida no arquivo (mesmo número) vira uma só.
// Tudo aqui é só leitura: quem grava é a função nex_import do banco.

export interface NexCliente {
  nex_id: string;
  nex_codigo: string;
  person_type: "PF" | "PJ";
  name: string;
  document: string;
  email: string;
  phone: string;
  whatsapp: string;
  zipcode: string;
  street: string;
  number: string;
  district: string;
  city: string;
  state: string;
}

export interface NexProduto {
  name: string;
  barcode: string;
  sku: string;
  category: string;
  unit: string;
  sale_price: number;
  type: "equipamento" | "suprimento" | "peca" | "acessorio" | "servico_avulso";
}

export interface NexVenda {
  codigo: number;
  customer: string;
  total: number;
}

type Progress = (pct: number) => void;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

// Bytes → string com 1 caractere por byte (código = valor do byte). Permite
// usar regex e indexOf nativos sobre o binário sem trocar os deslocamentos.
export function toLatin1(buf: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < buf.length; i += 0x8000) {
    parts.push(String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000) as unknown as number[]));
  }
  return parts.join("");
}

function int64At(buf: Uint8Array, off: number): number {
  if (off < 0 || off + 8 > buf.length) return NaN;
  return Number(new DataView(buf.buffer, buf.byteOffset + off, 8).getBigInt64(0, true));
}

const printable = (b: number) => b >= 0x20 && b <= 0x7e;
const latinHigh = (b: number) => b >= 0xc0 && b <= 0xff;

// Textos UTF-16 LE (WideString do Delphi) dentro de um trecho de bytes.
function utf16Strings(buf: Uint8Array, start: number, end: number, minLen: number, maxLen = Infinity): { off: number; s: string }[] {
  const out: { off: number; s: string }[] = [];
  let i = start;
  while (i < end - 4) {
    if (printable(buf[i]) && buf[i + 1] === 0) {
      let j = i;
      while (j + 1 < end && (printable(buf[j]) || latinHigh(buf[j])) && buf[j + 1] === 0) j += 2;
      const len = (j - i) >> 1;
      if (len >= minLen && len <= maxLen) {
        let s = "";
        for (let k = i; k < j; k += 2) s += String.fromCharCode(buf[k]);
        out.push({ off: i - start, s });
      }
      i = j;
    }
    i += 1;
  }
  return out;
}

const onlyDigits = (s: string) => (s || "").replace(/\D+/g, "");
const stripAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

// str.isupper() do Python: tem letra e nenhuma minúscula.
function isUpperPy(s: string): boolean {
  let cased = false;
  for (const ch of s) {
    if (ch.toLowerCase() !== ch.toUpperCase()) {
      cased = true;
      if (ch !== ch.toUpperCase()) return false;
    }
  }
  return cased;
}

// ───────────────────────── CLIENTES (Cliente.nx1) ─────────────────────────

const UF_NAMES: Record<string, string> = {
  ACRE: "AC", ALAGOAS: "AL", AMAPA: "AP", AMAZONAS: "AM", BAHIA: "BA", CEARA: "CE", "DISTRITO FEDERAL": "DF",
  "ESPIRITO SANTO": "ES", GOIAS: "GO", MARANHAO: "MA", "MATO GROSSO": "MT", "MATO GROSSO DO SUL": "MS",
  "MINAS GERAIS": "MG", PARA: "PA", PARAIBA: "PB", PARANA: "PR", PERNAMBUCO: "PE", PIAUI: "PI",
  "RIO DE JANEIRO": "RJ", "RIO GRANDE DO NORTE": "RN", "RIO GRANDE DO SUL": "RS", RONDONIA: "RO",
  RORAIMA: "RR", "SANTA CATARINA": "SC", "SAO PAULO": "SP", SERGIPE: "SE", TOCANTINS: "TO",
};
const RE_CEP = /^\d{5}-\d{3}$/;
const RE_DOC = /^(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{14}|\d{11})$/;
const RE_EMAIL = /^[\p{L}\p{N}_.-]+@[\p{L}\p{N}_.-]+\.[\p{L}\p{N}_]+$/u;
const RE_PHONE = /^\(?\d{2,3}\)?\s*\d?\s*\d{4,5}\s*-?\s*\d{3,4}$/;
const RE_IBGE = /^\d{7}$/;
const RE_STREET = /^(R\.|Rua|RUA|Av\.?\s|Avenida|AVENIDA|Tv\.|Travessa|Praca|Praça|Rod\.|Rodovia|Alameda|Beco|Estrada)/i;
const isUf = (s: string) => stripAccents(s).toUpperCase() in UF_NAMES;

function validDoc(d: string): boolean {
  if (!/^(\d{11}|\d{14})$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const n = d.split("").map(Number);
  const sum = (w: number[]) => w.reduce((acc, x, i) => acc + n[i] * x, 0);
  if (d.length === 11) {
    const cpfDv = (w: number[]) => { const r = (sum(w) * 10) % 11; return r === 10 ? 0 : r; };
    return cpfDv([10, 9, 8, 7, 6, 5, 4, 3, 2]) === n[9] && cpfDv([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === n[10];
  }
  const cnpjDv = (w: number[]) => { const r = sum(w) % 11; return r < 2 ? 0 : 11 - r; };
  return cnpjDv([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === n[12] && cnpjDv([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === n[13];
}

export function parseClientes(buf: Uint8Array): NexCliente[] {
  const text = toLatin1(buf);
  // registro: FE + id (uint32) + Codigo (dígitos) \0 + CodigoKey (6-15 dígitos) \0
  const re = /\xfe[\s\S]{4}\d{1,5}\x00\d{6,15}\x00/g;
  const firstPos = new Map<number, number>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const id = buf[m.index + 1] | (buf[m.index + 2] << 8) | (buf[m.index + 3] << 16) | (buf[m.index + 4] << 24);
    if (id > 0 && id < 100000 && !firstPos.has(id)) firstPos.set(id, m.index);
    re.lastIndex = m.index + 1;
  }
  const positions = [...firstPos.values()].sort((a, b) => a - b);

  const out: NexCliente[] = [];
  positions.forEach((pos, i) => {
    const end = i + 1 < positions.length ? positions[i + 1] : Math.min(buf.length, pos + 5000);
    const id = buf[pos + 1] | (buf[pos + 2] << 8) | (buf[pos + 3] << 16) | (buf[pos + 4] << 24);
    const null1 = text.indexOf("\x00", pos + 5);
    const null2 = text.indexOf("\x00", null1 + 1);
    if (null1 < 0 || null2 < 0 || null2 >= end) return;
    const codigo = text.slice(pos + 5, null1).trim();
    const strs = utf16Strings(buf, null2 + 1, end, 1).map((x) => x.s.trim()).filter(Boolean);
    if (!strs.length) return;
    const nome = strs[0];
    const rest = strs.slice(1);
    const r = { street: "", numero: "", bairro: "", city: "", uf: "", cep: "", document: "", email: "", phones: [] as string[] };

    const ufIdx = rest.findIndex(isUf);
    if (ufIdx >= 0) {
      r.uf = UF_NAMES[stripAccents(rest[ufIdx]).toUpperCase()];
      for (let b = ufIdx - 1; b >= 0; b--) {
        const c = rest[b];
        if (RE_IBGE.test(c) || RE_CEP.test(c) || RE_DOC.test(c) || RE_PHONE.test(c) || RE_EMAIL.test(c)) continue;
        r.city = c;
        for (let bb = b - 1; bb >= 0; bb--) {
          const c2 = rest[bb];
          if (RE_IBGE.test(c2) || RE_DOC.test(c2) || RE_PHONE.test(c2) || RE_EMAIL.test(c2)) continue;
          if (RE_STREET.test(c2)) r.street = c2;
          else if (/^\d+$/.test(c2) && c2.length <= 6) r.numero = c2;
          else if (!r.bairro) r.bairro = c2;
          break;
        }
        break;
      }
    }
    for (const s of rest) {
      if (RE_EMAIL.test(s) && !r.email) r.email = s;
      else if (RE_CEP.test(s) && !r.cep) r.cep = s;
      // número com cara de CPF mas dígito verificador errado é telefone (segue para a regra de baixo)
      else if (RE_DOC.test(s) && !r.document && validDoc(onlyDigits(s))) r.document = s;
      else if (RE_PHONE.test(s) && r.phones.length < 4) r.phones.push(s);
      else if (RE_STREET.test(s) && !r.street) r.street = s;
    }

    const doc = onlyDigits(r.document);
    let phone = "", whatsapp = "";
    for (const p of r.phones) {
      const d = onlyDigits(p);
      if (!d) continue;
      if ((d.length === 11 || d.length === 10) && d[2] === "9") { if (!whatsapp) whatsapp = d; }
      else if (!phone) phone = d;
    }
    if (!phone && whatsapp) phone = whatsapp;
    if (!whatsapp && phone.length >= 10) whatsapp = phone;

    out.push({
      nex_id: String(id), nex_codigo: codigo, person_type: doc.length === 14 ? "PJ" : "PF", name: nome,
      document: doc,
      email: r.email, phone, whatsapp, zipcode: onlyDigits(r.cep), street: r.street, number: r.numero,
      district: r.bairro, city: r.city, state: r.uf,
    });
  });
  return out;
}

// ───────────────────────── PRODUTOS (Produto.nx1) ─────────────────────────

const SCHEMA_PREFIXES = ["Tnx", "nxt", "NexusDB", "Stream", "Files", "Record", "Fields", "Blob", "Indices", "IndexFields",
  "Locale", "AutoInc", "CustomDescs", "Data/DataDict", "Variable", "fk_", "uid_", "nx1xDefault", "File"];
const UNITS = new Set(["UN", "UND", "KG", "L", "PC", "CX", "PCT", "M", "M2", "M3"]);
const NAME_EXCLUDES = ["volume de tinta", "para uso nas", "hp deskjet", "photosmart", "paginas", "hp officejet", "hp d110",
  "hp pavilion", "incluso", "compatível", "compativel", "- hp", "mfp", "envy"];
const RE_EAN = /^\d{12,14}$/;
const RE_ALNUM_CODE = /^[A-Z0-9-]{3,15}$/;
// "nulos" do NEX que parecem preço
const MAGIC_NULLS = new Set([0, 16_777_216, 16_711_680, 33_488_900, 256, 65_536, 65_280]);

function isProductName(s: string): boolean {
  if (s.length < 8 || !s.includes(" ")) return false;
  const c = s[0];
  if (c.toLowerCase() === c.toUpperCase() || c !== c.toUpperCase()) return false; // 1ª letra maiúscula
  const sl = s.toLowerCase();
  if (NAME_EXCLUDES.some((x) => sl.includes(x))) return false;
  if (/^[-.,@/]/.test(s)) return false;
  return s.trim().split(/\s+/).length >= 2;
}

export function productType(categoria: string, nome: string): NexProduto["type"] {
  const t = `${categoria} ${nome}`.toUpperCase();
  const has = (ks: string[]) => ks.some((k) => t.includes(k));
  if (has(["TECLADO", "MOUSE", "CABO", "CARREGADOR", "FONE", "CHIP", "PEN DRIVE", "PENDRIVE", "HD ", "SSD", "MOUSEPAD", "WEBCAM"])) return "acessorio";
  if (has(["MONITOR", "IMPRESSORA", "COMPUTADOR", "NOTEBOOK", "NOBREAK", "ESTABILIZADOR", "GABINETE", "TANQUE TINTA"])) return "equipamento";
  if (has(["SERVI", "RECARGA", "MANUTEN", "INSTALA"])) return "servico_avulso";
  return "suprimento";
}

export function parseProdutos(buf: Uint8Array): NexProduto[] {
  const strings = utf16Strings(buf, 0, buf.length, 2, 150)
    .map((x) => ({ off: x.off, s: x.s.trim() }))
    .filter((x) => x.s && x.off > 40000 && !SCHEMA_PREFIXES.some((p) => x.s.startsWith(p)));

  const found: { descricao: string; ean: string; codigo: string; categoria: string; unidade: string }[] = [];
  strings.forEach(({ off, s }, idx) => {
    if (!isProductName(s)) return;
    let ean = "", codigo = "", categoria = "", unid = "";
    for (let back = Math.max(0, idx - 15); back < idx; back++) {
      const prev = strings[back];
      if (off - prev.off > 3000) continue;
      const p = prev.s;
      if (isProductName(p)) { ean = codigo = categoria = unid = ""; continue; }
      if (RE_EAN.test(p) && !ean) ean = p;
      else if (UNITS.has(p)) unid = p;
      else if (isUpperPy(p) && !p.includes(" ") && p.length >= 4 && p.length <= 20 && !RE_EAN.test(p) && !/\d/.test(p)) categoria = p;
      else if (RE_ALNUM_CODE.test(p) && !codigo && !ean) codigo = p;
    }
    found.push({ descricao: s, ean, codigo, categoria, unidade: unid });
  });

  const seen = new Set<string>();
  const unique = found.filter((p) => {
    const k = `${p.descricao.toLowerCase().trim()}\u0001${p.ean}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Preço de venda: logo depois da Descricao vem a Unid (texto) e então o Preco (Currency = int64 / 10000).
  const text = toLatin1(buf);
  const priceStr = new Map<number, string>();
  unique.forEach((p, i) => {
    const desc = p.descricao.trim();
    let needle = "";
    for (const ch of desc) needle += ch + "\x00";
    const pos = text.indexOf(needle);
    if (pos < 0) return;
    const unidStart = pos + needle.length + 2;
    let unidEnd = unidStart;
    while (unidEnd + 1 < buf.length && !(buf[unidEnd] === 0 && buf[unidEnd + 1] === 0)) {
      unidEnd += 2;
      if (unidEnd - unidStart > 20) break;
    }
    const raw = int64At(buf, unidEnd + 2);
    if (Number.isNaN(raw) || MAGIC_NULLS.has(raw)) return;
    if (raw >= 100 && raw <= 500_000_000) priceStr.set(i, (raw / 10000).toFixed(2));
  });
  // valor repetido em 10+ produtos é marcador do NEX, não preço
  const freq = new Map<string, number>();
  priceStr.forEach((v) => freq.set(v, (freq.get(v) || 0) + 1));

  return unique.map((p, i) => {
    const pv = priceStr.get(i);
    const cat = p.categoria.replace(/[^A-Za-zÀ-ú0-9 \-/]/g, "").trim();
    return {
      name: p.descricao.trim(),
      barcode: p.ean,
      sku: p.codigo,
      category: cat.length >= 3 && !/^\d+$/.test(cat) ? cat : "",
      unit: p.unidade || "UN",
      sale_price: pv && (freq.get(pv) || 0) < 10 ? Number(pv) : 0,
      type: productType(p.categoria, p.descricao),
    };
  });
}

// ───────────────────────── VENDAS (Tran.nx1) ─────────────────────────

const MAX_CODIGO = 50_000; // número maior que isso é outro campo que parece número de venda

export async function parseVendas(buf: Uint8Array, clientNames: string[], onProgress?: Progress, funcionario = "admin"): Promise<NexVenda[]> {
  const names = new Map<string, string>();
  for (const n of clientNames) {
    const t = (n || "").trim();
    if (t.length >= 4 && t.length <= 60) names.set(t, t);
  }
  const text = toLatin1(buf);
  const pages: number[] = [];
  for (let p = text.indexOf("NXHD", 1_000_000); p >= 0; p = text.indexOf("NXHD", p + 1)) pages.push(p);

  const funcTag = `${funcionario}\x00`;
  const best = new Map<number, NexVenda>();
  for (let i = 0; i < pages.length; i++) {
    if (i % 1500 === 0) { onProgress?.(i / pages.length); await tick(); }
    const start = pages[i];
    const end = Math.min(buf.length, start + 4096);
    const page = text.slice(start, end);

    const cod = /(\d{1,6})\x00\x00/.exec(page.slice(40, 120));
    const codigo = cod ? Number(cod[1]) : 0;
    if (!(codigo >= 1 && codigo <= MAX_CODIGO)) continue;

    let customer = "";
    for (const { s } of utf16Strings(buf, start, end, 4, 60)) {
      const hit = names.get(s.trim());
      if (hit) { customer = hit; break; }
    }

    // Total: logo depois do primeiro "<funcionário>\0" (campo Func), Currency = int64 / 10000
    let total = 0;
    const fp = page.indexOf(funcTag);
    if (fp >= 0) {
      const raw = int64At(buf, start + fp + funcTag.length);
      if (raw > 0 && raw < 10_000_000_000) total = Math.round(raw / 100) / 100;
    }

    const prev = best.get(codigo);
    const score = (v: NexVenda) => (v.total > 0 ? 2 : 0) + (v.customer ? 1 : 0);
    const cur = { codigo, customer, total };
    if (!prev || score(cur) > score(prev)) best.set(codigo, cur);
  }
  onProgress?.(1);
  return [...best.values()].sort((a, b) => a.codigo - b.codigo);
}

// ───────────────────────── datas das vendas ─────────────────────────
// O NEX guarda a data num formato que ninguém conseguiu ler. O número da venda
// cresce com o tempo, então a data é ESTIMADA pela posição do número:
// * entre vendas já importadas: proporcional entre a primeira e a última;
// * depois da última importada: proporcional até a data do backup;
// * sem importação anterior: proporcional da "1ª venda" até a data do backup.

export interface DateAnchors {
  codigoMin: number | null;
  codigoMax: number | null;
  dateMin: string | null; // yyyy-mm-dd
  dateMax: string | null;
}

const DAY = 86_400_000;
const toDay = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const fromDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function estimateDates(codigos: number[], a: DateAnchors, backupDate: string, firstSaleDate: string): Map<number, string> {
  const out = new Map<number, string>();
  if (!codigos.length) return out;
  const maxCod = Math.max(...codigos);
  const minCod = Math.min(...codigos);
  const lerp = (c: number, c0: number, c1: number, d0: number, d1: number) =>
    c1 === c0 ? d1 : d0 + Math.round(((c - c0) / (c1 - c0)) * ((d1 - d0) / DAY)) * DAY;
  const bk = toDay(backupDate);
  const has = a.codigoMin != null && a.codigoMax != null && a.dateMin && a.dateMax;
  for (const c of codigos) {
    let t: number;
    if (!has) t = lerp(c, minCod, maxCod, toDay(firstSaleDate), bk);
    else if (c > a.codigoMax!) t = lerp(c, a.codigoMax!, maxCod, toDay(a.dateMax!), Math.max(bk, toDay(a.dateMax!)));
    else if (c < a.codigoMin!) t = toDay(a.dateMin!);
    else t = lerp(c, a.codigoMin!, a.codigoMax!, toDay(a.dateMin!), toDay(a.dateMax!));
    out.set(c, fromDay(t));
  }
  return out;
}
