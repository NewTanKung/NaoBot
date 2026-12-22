import React from "react";
import { createRoot } from "react-dom/client";
import "./v2/styles/liquid-glass.css";
import { NaoAppV2 } from "./v2/NaoAppV2";
import { createLiveClient } from "./v2/liveClient";

const liveClient = createLiveClient();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <NaoAppV2 client={liveClient} />
  </React.StrictMode>,
);
