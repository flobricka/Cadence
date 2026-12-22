import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";

import App from "../src/App";
import { initTheme } from "../src/lib/theme";
import "../src/styles/global.css";
import { installDemoApi } from "./api";

installDemoApi();
initTheme();

// Routes live in memory, so the build also works from a folder or an embed.
createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={[window.location.pathname + window.location.search]}>
    <App />
  </MemoryRouter>,
);
