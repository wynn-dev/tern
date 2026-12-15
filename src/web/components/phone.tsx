import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2Icon, SmartphoneIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { encode } from "uqr";
import { api, type Device, type Pairing } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";

const seen = (ms: number) => {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 2) return "Active now";
  if (min < 60) return `Last seen ${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `Last seen ${h} h ago` : `Last seen ${new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" })}`;
};

/** The QR as one SVG path, dark on white in either theme so any camera reads it. */
function Qr({ text }: { text: string }) {
  const { d, size } = useMemo(() => {
    const qr = encode(text, { ecc: "M", border: 2 });
    let d = "";
    qr.data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
    return { d, size: qr.size };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Pairing QR code" className="size-44 shrink-0 rounded-md bg-white" shapeRendering="crispEdges">
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Settings › Phone: pair a phone with a QR, and the phones already paired, each one revocable. */
export function PhoneSection() {
  const qc = useQueryClient();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const { data } = useQuery({ queryKey: ["devices"], queryFn: api.devices, refetchInterval: pairing ? 2000 : false, staleTime: 0 });
  const devices = data?.devices ?? [];
  const personal = data?.personal && data.canAllowMoney;

  const start = useMutation({ mutationFn: api.pairPhone, onSuccess: setPairing, onError: (e) => toast.error(`Couldn't start pairing: ${e.message}`) });

  // a phone that just paired shows up in the list: the QR has done its job
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const ids = new Set(data.devices.map((d) => d.id));
    if (known.current && pairing) {
      const added = data.devices.find((d) => !known.current!.has(d.id));
      if (added) {
        setPairing(null);
        toast.success(`Paired ${added.name}`);
      }
    }
    known.current = ids;
  }, [data, pairing]);

  // the code runs out: hide it rather than show one that no longer works
  useEffect(() => {
    if (!pairing) return;
    const t = setTimeout(() => setPairing(null), pairing.expiresAt - Date.now());
    return () => clearTimeout(t);
  }, [pairing]);

  return (
    <section className="space-y-2.5">
      <h3 className="text-[13px] font-semibold">Phone</h3>
      {data && <p className="text-[12.5px] text-muted-foreground">
        {personal ? "Your personal phone gets Mail, Calendar and full Money access, including settings, bank connections, exports and assistant tokens." :
          data.personal ? "Money isn’t available in this session. You can still pair for Mail and Calendar." :
          data.canAllowMoney ? "Pair your own phone for Mail, Calendar and Money, including viewing and editing your ledger." :
          "Pair for Mail and Calendar. To include Money, use the Money owner’s browser or the computer running Tern."}
      </p>}
      {devices.length > 0 && (
        <div className="divide-y rounded-lg border">
          {devices.map((d) => (
            <DeviceRow key={d.id} device={d} personal={personal} onChange={() => void qc.invalidateQueries({ queryKey: ["devices"] })} />
          ))}
        </div>
      )}
      {pairing ? (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border p-3">
          {pairing.urls.length ? (
            <>
              <Qr text={pairing.link} />
              <div className="min-w-36 flex-1 space-y-2 text-[12px] text-muted-foreground">
                <p>{pairing.includeSettings ? "Mail, Calendar and full Money access" : pairing.money ? "Mail, Calendar and Money" : "Mail and Calendar only"}</p>
                <div className="font-mono text-[18px] font-medium tracking-[0.2em] text-foreground">{pairing.code}</div>
                <ul className="space-y-0.5 font-mono">
                  {pairing.urls.map((u) => (
                    <li key={u} className="truncate">
                      {u}
                    </li>
                  ))}
                </ul>
                <Button size="sm" variant="outline" onClick={() => setPairing(null)}>
                  Done
                </Button>
              </div>
            </>
          ) : (
            <div className="space-y-2 text-[12.5px] text-muted-foreground">
              <p>
                Tern only listens on this computer. Run <code className="font-mono text-foreground">tern config host 0.0.0.0</code> and{" "}
                <code className="font-mono text-foreground">tern restart</code>, then pair.
              </p>
              <Button size="sm" variant="outline" onClick={() => setPairing(null)}>
                Done
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => start.mutate({ money: !!data?.canAllowMoney, ...(personal && { includeSettings: true }) })} disabled={!data || start.isPending}>
            {start.isPending ? <Loader2Icon className="animate-spin" /> : <SmartphoneIcon />} {data?.personal && !personal ? "Mail and Calendar only" : "Pair a phone"}
          </Button>
          {data?.canAllowMoney && <Button variant="ghost" onClick={() => start.mutate({ money: false })} disabled={start.isPending}>Mail and Calendar only</Button>}
        </div>
      )}
    </section>
  );
}

function DeviceRow({ device: d, personal, onChange }: { device: Device; personal?: boolean; onChange: () => void }) {
  const action = personal ? "Allow full Money access" : "Allow Money";
  const allow = useMutation({
    mutationFn: () => api.allowMoney(d.id, personal),
    onSuccess: () => {
      toast.success(`Money allowed on ${d.name}`);
      onChange();
    },
    onError: (error) => toast.error(error.message),
  });
  const revoke = useMutation({
    mutationFn: () => api.revokeDevice(d.id),
    onSuccess: () => {
      toast.success(`Unpaired ${d.name}`);
      onChange();
    },
    onError: (e) => toast.error(`Couldn't unpair ${d.name}: ${e.message}`),
  });
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <SmartphoneIcon className="size-4 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-44">
          <div className="wrap-anywhere text-[13px] font-medium"><bdi>{d.name}</bdi></div>
          <div className="text-[12px] text-muted-foreground">{seen(d.lastSeen)}</div>
          {d.money !== undefined && <div className="text-[12px] text-muted-foreground">
            {d.moneySettings ? "Full Money access" : d.money ? "Money ledger only" : "Mail and Calendar only"}
            {(!d.money || personal) && <div>Paired {new Date(d.createdAt).toLocaleString()}</div>}
          </div>}
        </div>
        {(d.money === false || (personal && !d.moneySettings)) && <Button size="sm" variant="outline" aria-label={`${action} on ${d.name}`}
          disabled={allow.isPending || revoke.isPending} onClick={() => allow.mutate()}>{action}</Button>}
      </div>
      <IconButton
        label={`Unpair ${d.name}`}
        disabled={allow.isPending || revoke.isPending}
        onClick={() => confirm(`Unpair ${d.name}? It stops reaching Tern at once.`) && revoke.mutate()}
      >
        {revoke.isPending ? <Loader2Icon className="!size-3.5 animate-spin" /> : <Trash2Icon className="!size-3.5" />}
      </IconButton>
    </div>
  );
}
