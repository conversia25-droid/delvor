/* Outros endereços do cliente (migration 77). O principal continua no cadastro (customers.*).
   Idêntico nos dois repos. */
import { supabase } from "@/integrations/supabase/client";
import { customerAddress } from "@/lib/delivery";
import { formatPhone } from "@/lib/formatters";

const db = supabase as any;

export type AddressFields = {
  zipcode: string; street: string; number: string; complement: string;
  district: string; city: string; state: string;
};

/** Endereço na tela. Sem `id` = ainda não gravado; `key` é só para o React. */
export type CustomerAddress = AddressFields & {
  id?: string; key: string; label: string;
  contact_name: string; contact_phone: string; notes: string;
};

/** Opção para escolher o endereço (OS, expedição). */
export type AddressOption = {
  key: string; label: string; line: string; hint: string | null;
};

const FIELDS = "id, label, zipcode, street, number, complement, district, city, state, contact_name, contact_phone, notes";
const digits = (v: string) => v.replace(/\D+/g, "");
let seq = 0;

export function newAddress(patch: Partial<CustomerAddress> = {}): CustomerAddress {
  return {
    key: `novo-${++seq}`, label: "", zipcode: "", street: "", number: "", complement: "", district: "",
    city: "", state: "", contact_name: "", contact_phone: "", notes: "", ...patch,
  };
}

function fromRow(r: any): CustomerAddress {
  return newAddress({
    id: r.id, key: r.id, label: r.label || "", zipcode: r.zipcode || "", street: r.street || "", number: r.number || "",
    complement: r.complement || "", district: r.district || "", city: r.city || "", state: r.state || "",
    contact_name: r.contact_name || "", contact_phone: r.contact_phone || "", notes: r.notes || "",
  });
}

function isMissingTable(err: { code?: string; message?: string } | null | undefined) {
  return !!err && (["42P01", "PGRST205"].includes(err.code || "") || /customer_addresses.*(does not exist|schema cache)/i.test(err.message || ""));
}

export function addressIsEmpty(a: Partial<AddressFields>) {
  return ![a.zipcode, a.street, a.number, a.complement, a.district, a.city].some((v) => (v || "").trim());
}

/** Contato e referência numa linha ("Falar com Ana (11) 90000-0000 · portão azul"). */
export function addressHint(a: Pick<CustomerAddress, "contact_name" | "contact_phone" | "notes">): string {
  const who = [a.contact_name.trim(), formatPhone(a.contact_phone)].filter(Boolean).join(" ");
  return [who && `Falar com ${who}`, a.notes.trim()].filter(Boolean).join(" · ");
}

/** `missing` = banco ainda sem a migration 77 (as telas escondem o recurso). */
export async function listCustomerAddresses(customerId: string): Promise<{ data: CustomerAddress[]; missing: boolean; error: string | null }> {
  const { data, error } = await db.from("customer_addresses").select(FIELDS).eq("customer_id", customerId).order("created_at");
  if (error) return { data: [], missing: isMissingTable(error), error: error.message };
  return { data: ((data as any[]) || []).map(fromRow), missing: false, error: null };
}

/** Para o cadastro novo, em que ainda não há cliente para consultar. */
let available: boolean | null = null;
export async function customerAddressesAvailable(): Promise<boolean> {
  if (available) return true;
  const { error } = await db.from("customer_addresses").select("id").limit(1);
  if (!error) available = true;
  return !error;
}

/** Grava a lista: inclui, altera e apaga o que saiu dela (`original` = o que foi carregado). */
export async function syncCustomerAddresses(
  companyId: string, customerId: string, list: CustomerAddress[], original: CustomerAddress[],
): Promise<string | null> {
  const payload = (a: CustomerAddress) => ({
    label: a.label.trim() || "Outro endereço",
    zipcode: digits(a.zipcode) || null, street: a.street.trim() || null, number: a.number.trim() || null,
    complement: a.complement.trim() || null, district: a.district.trim() || null, city: a.city.trim() || null,
    state: a.state.trim().toUpperCase() || null, contact_name: a.contact_name.trim() || null,
    contact_phone: digits(a.contact_phone) || null, notes: a.notes.trim() || null,
  });
  const same = (a: CustomerAddress, b?: CustomerAddress) => !!b && JSON.stringify(payload(a)) === JSON.stringify(payload(b));
  const keep = list.filter((a) => !addressIsEmpty(a));

  for (const a of keep) {
    if (!a.id || same(a, original.find((o) => o.id === a.id))) continue;
    const { error } = await db.from("customer_addresses").update(payload(a)).eq("id", a.id);
    if (error) return error.message;
  }
  const gone = original.filter((o) => o.id && !keep.some((a) => a.id === o.id)).map((o) => o.id);
  if (gone.length) {
    const { error } = await db.from("customer_addresses").delete().in("id", gone);
    if (error) return error.message;
  }
  // Inclui por último: se falhar e a pessoa salvar de novo, nada duplica.
  const fresh = keep.filter((a) => !a.id).map((a) => ({ ...payload(a), company_id: companyId, customer_id: customerId }));
  if (fresh.length) {
    const { error } = await db.from("customer_addresses").insert(fresh);
    if (error) return error.message;
  }
  return null;
}

/** Principal + outros, já em uma linha, para escolher onde entregar/buscar. */
export async function listAddressOptions(customerId: string): Promise<AddressOption[]> {
  const [c, others] = await Promise.all([
    db.from("customers").select("street, number, complement, district, city, state").eq("id", customerId).maybeSingle(),
    listCustomerAddresses(customerId),
  ]);
  const out: AddressOption[] = [];
  const main = customerAddress(c?.data);
  if (main) out.push({ key: "principal", label: "Principal", line: main, hint: null });
  for (const a of others.data) {
    const line = customerAddress(a);
    if (line) out.push({ key: a.key, label: a.label || "Outro endereço", line, hint: addressHint(a) || null });
  }
  return out;
}
