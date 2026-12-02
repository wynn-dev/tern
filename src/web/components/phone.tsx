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
  const { data } = useQuery({ queryKey: ["devices"], queryFn: api.devices, refetchInterval: pairing ? 2000 : false });
  const devices = data?.devices ?? [];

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
      {devices.length > 0 && (
        <div className="divide-y rounded-lg border">
          {devices.map((d) => (
            <DeviceRow key={d.id} device={d} onRevoked={() => void qc.invalidateQueries({ queryKey: ["devices"] })} />
          ))}
        </div>
      )}
      {pairing ? (
        <div className="flex items-center gap-4 rounded-lg border p-3">
          {pairing.urls.length ? (
            <>
              <Qr text={pairing.link} />
              <div className="min-w-0 flex-1 space-y-2 text-[12px] text-muted-foreground">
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
        <Button variant="outline" onClick={() => start.mutate()} disabled={start.isPending}>
          {start.isPending ? <Loader2Icon className="animate-spin" /> : <SmartphoneIcon />} Pair a phone
        </Button>
      )}
    </section>
  );
}

function DeviceRow({ device: d, onRevoked }: { device: Device; onRevoked: () => void }) {
  const revoke = useMutation({
    mutationFn: () => api.revokeDevice(d.id),
    onSuccess: () => {
      toast.success(`Unpaired ${d.name}`);
      onRevoked();
    },
    onError: (e) => toast.error(`Couldn't unpair ${d.name}: ${e.message}`),
  });
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <SmartphoneIcon className="size-4 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{d.name}</div>
        <div className="text-[12px] text-muted-foreground">{seen(d.lastSeen)}</div>
      </div>
      <IconButton
        label={`Unpair ${d.name}`}
        disabled={revoke.isPending}
        onClick={() => confirm(`Unpair ${d.name}? It stops reaching Tern at once.`) && revoke.mutate()}
      >
        {revoke.isPending ? <Loader2Icon className="!size-3.5 animate-spin" /> : <Trash2Icon className="!size-3.5" />}
      </IconButton>
    </div>
  );
}
