// Browser entrypoint mounting the React 19 Pi Geek Interviewer console.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const container = document.getElementById("root");
if (!container) {
	throw new Error("Root element #root missing in index.html");
}

createRoot(container).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
