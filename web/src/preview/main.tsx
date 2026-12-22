import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../v2/styles/liquid-glass.css";
import { NaoAppV2 } from "../v2/NaoAppV2";
import { PreviewMockClient, type PreviewScenario } from "./mockClient";
import { PreviewDock } from "./PreviewDock";

function PreviewRoot() {
  const client = useMemo(() => new PreviewMockClient(), []);
  const [scenario, setScenario] = useState<PreviewScenario>("music");
  const [owner, setOwner] = useState(true);
  const [sessionKey, setSessionKey] = useState(0);

  const handleScenario = (next: PreviewScenario) => {
    const wasLogin = scenario === "login";
    client.setScenario(next);
    setScenario(next);
    if (next !== "stale" && next !== "error" || wasLogin) {
      setSessionKey((k) => k + 1);
    }
  };

  const handleOwner = (next: boolean) => {
    client.setOwner(next);
    setOwner(next);
    setSessionKey((k) => k + 1);
  };

  const handlePreviewLogin = () => {
    client.loginPreview();
    setScenario("music");
    setSessionKey((k) => k + 1);
  };

  return (
    <>
      <NaoAppV2
        key={sessionKey}
        client={client}
        previewMode
        onPreviewLogin={handlePreviewLogin}
      />
      <PreviewDock
        scenario={scenario}
        owner={owner}
        onScenario={handleScenario}
        onOwnerChange={handleOwner}
      />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <PreviewRoot />
  </React.StrictMode>,
);
