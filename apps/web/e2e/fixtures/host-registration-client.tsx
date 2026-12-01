import React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { HostSelfRegistrationForm } from "../../src/components/host/HostSelfRegistrationForm";

Object.assign(globalThis, { React });

type Props = Parameters<typeof HostSelfRegistrationForm>[0];

// The server's markup, and then the browser's hydration of it: the order the page really goes through (#890). The form reads what this tab kept
// in `sessionStorage` only in the browser, so the first (hydrating) render is the server's and the kept input comes in after it.
window.renderRegistration = (props: Props) => renderToString(<HostSelfRegistrationForm {...props} />);
window.hydrateRegistration = (props: Props) => { hydrateRoot(document.getElementById("root")!, <HostSelfRegistrationForm {...props} />); };
