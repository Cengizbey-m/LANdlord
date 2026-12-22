import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Counter } from "./Counter.tsx";
import { Kiosk } from "./Kiosk.tsx";
import "./styles.css";

const station = /^\/kiosk\/([\w-]+)$/.exec(location.pathname)?.[1];

createRoot(document.getElementById("root")!).render(<StrictMode>{station ? <Kiosk station={station} /> : <Counter />}</StrictMode>);
