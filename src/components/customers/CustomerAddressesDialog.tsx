/* Janela para editar os outros endereços direto da ficha do cliente (migration 77).
   Idêntico nos dois repos. */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { newAddress, syncCustomerAddresses, type CustomerAddress } from "@/lib/customerAddresses";
import CustomerAddressesEditor from "@/components/customers/CustomerAddressesEditor";

export default function CustomerAddressesDialog({
  open, onOpenChange, customerId, customerName, addresses, onSaved,
}: {
  open: boolean; onOpenChange: (o: boolean) => void;
  customerId: string; customerName: string;
  addresses: CustomerAddress[]; onSaved: () => void;
}) {
  const { user } = useAuth();
  const [list, setList] = useState<CustomerAddress[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setList(addresses.length ? addresses : [newAddress()]);
  }, [open]);

  async function save() {
    if (!user?.company_id) return;
    setSaving(true);
    const error = await syncCustomerAddresses(user.company_id, customerId, list, addresses);
    setSaving(false);
    if (error) { toast({ title: "Não foi possível salvar", description: error, variant: "destructive" }); return; }
    toast({ title: "Endereços atualizados" });
    onOpenChange(false);
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Outros endereços</DialogTitle>
          <DialogDescription>{customerName}. O endereço principal fica no cadastro do cliente.</DialogDescription>
        </DialogHeader>
        <CustomerAddressesEditor value={list} onChange={setList} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
