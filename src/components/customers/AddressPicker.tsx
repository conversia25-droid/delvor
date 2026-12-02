/* Atalhos com os endereços do cliente (principal + outros) para preencher um campo.
   Idêntico nos dois repos. */
import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { listAddressOptions, type AddressOption } from "@/lib/customerAddresses";

export default function AddressPicker({
  customerId, current, min = 1, disabled, onPick,
}: {
  customerId: string | null | undefined;
  /** Texto que está no campo: marca o endereço escolhido. */
  current: string;
  /** Só aparece a partir desta quantidade de endereços. */
  min?: number;
  disabled?: boolean;
  onPick: (o: AddressOption) => void;
}) {
  const [options, setOptions] = useState<AddressOption[]>([]);

  useEffect(() => {
    setOptions([]);
    if (!customerId) return;
    let alive = true;
    listAddressOptions(customerId).then((o) => { if (alive) setOptions(o); }).catch(() => { /* sem atalhos: o campo continua livre */ });
    return () => { alive = false; };
  }, [customerId]);

  if (options.length < min) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = current.trim() === o.line || current.startsWith(`${o.line} (`);
        return (
          <button
            key={o.key} type="button" disabled={disabled} title={o.line} aria-pressed={on} onClick={() => onPick(o)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors disabled:opacity-50 ${on ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted"}`}
          >
            <MapPin className="h-3 w-3" /> {o.label}
          </button>
        );
      })}
    </div>
  );
}
