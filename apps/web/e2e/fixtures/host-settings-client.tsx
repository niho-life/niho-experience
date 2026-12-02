import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { HostMembershipGuard } from "../../src/components/host/HostMembershipGuard";
import { HostProfileWorkspace } from "../../src/components/host/HostProfileWorkspace";
import { HostOperatingTeamPanel } from "../../src/components/host/HostOperatingTeamPanel";

Object.assign(globalThis, { React });

let root: Root | undefined;
const mount = (element: React.ReactNode) => {
  root ??= createRoot(document.getElementById("root")!);
  root.render(element);
};

window.mountHostGuard = (fingerprint) => mount(
  <React.StrictMode>
    <HostMembershipGuard key={fingerprint} initialFingerprint={fingerprint}>
      <div data-testid="private">Synthetic private view <label>合成の入力 <input /></label></div>
    </HostMembershipGuard>
  </React.StrictMode>,
);
window.mountHostTeam = (providerId, invitationsEnabled) => mount(<HostOperatingTeamPanel providerId={providerId} role="OWNER" mode="native" invitationsEnabled={invitationsEnabled} />);

window.mountHostProfile = ({ editable, kind, live = true, reviewStatus }) => mount(
  <HostProfileWorkspace key={kind} providerId="provider-a" name="合成のホスト" nameEn={null} kind={kind} editable={editable} live={live} reviewStatus={reviewStatus}
    initialBio={{ bioJa: "公開中の合成紹介", bioEn: "Published synthetic bio" }} />,
);
