import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Counter } from "./Counter.tsx";
import { Kiosk } from "./Kiosk.tsx";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const station = /^\/kiosk\/([\w-]+)$/.exec(location.pathname)?.[1];

// `vite build --mode demo` makes the public demo. No other build contains any of it.
if (import.meta.env.MODE === "demo") {
  const { demo, sleepWhenIdle } = await import("./demo.tsx");
  root.render(<StrictMode>{station ? <Kiosk station={station} /> : <Counter demo={demo} />}</StrictMode>);
  sleepWhenIdle(root);
} else {
  root.render(<StrictMode>{station ? <Kiosk station={station} /> : <Counter />}</StrictMode>);
}
