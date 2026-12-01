import { useState } from "react";
import { createRoot } from "react-dom/client";
import { HostSidePanel } from "@/components/host/HostSidePanel";

/** A panel whose child holds state of its own (a counter and a field), as 通訳の部屋 does. */
function Room() {
  const [count, setCount] = useState(0);
  return <div><button type="button" onClick={() => setCount((value) => value + 1)}>数える {count}</button><label>メモ<input aria-label="メモ" /></label></div>;
}

function Screen({ persistent }: { persistent: boolean }) {
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 400px" }}>
      <div>
        <button type="button" onClick={() => setOpen(true)}>開く</button>
        <button type="button" onClick={() => setBlocked((value) => !value)}>止める</button>
      </div>
      <HostSidePanel title="Hannah Kim" open={open} onClose={() => setOpen(false)} persistent={persistent} blocked={blocked ? "保存中です" : undefined}><Room /></HostSidePanel>
    </div>
  );
}

declare global {
  interface Window { mountHostSidePanel: (persistent?: boolean) => void }
}

window.mountHostSidePanel = (persistent = false) => createRoot(document.getElementById("root")!).render(<Screen persistent={persistent} />);
