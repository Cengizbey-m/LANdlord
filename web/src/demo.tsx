import type { Root } from "react-dom/client";
import { DEMO_TOKEN } from "../../shared/demo.ts";
import { type Demo, Sign } from "./Counter.tsx";
import { Guide } from "./Guide.tsx";
import { Race } from "./Race.tsx";

const IDLE_MS = 15 * 60_000;

export const demo: Demo = {
  token: DEMO_TOKEN,
  guide: (stations, copy) => <Guide stations={stations} copy={copy} />,
  race: (stations, post) => <Race stations={stations} post={post} />,
};

/** Takes the page down when nobody has touched it for a while: a forgotten tab would keep the server awake for days. */
export function sleepWhenIdle(root: Root) {
  let timer: ReturnType<typeof setTimeout>;
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(() => root.render(<Over />), IDLE_MS);
  };
  for (const touch of ["pointerdown", "keydown"]) addEventListener(touch, again);
  again();
}

function Over() {
  return (
    <main className="kiosk">
      <Sign />
      <h2>Your shift is over</h2>
      <p>Nothing happened here for fifteen minutes, so the server went to bed.</p>
      <button className="primary" onClick={() => location.reload()}>
        Start another one
      </button>
    </main>
  );
}
