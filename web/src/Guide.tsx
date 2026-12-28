import { useState } from "react";
import { encode } from "uqr";
import type { Station } from "../../shared/station.ts";

/** The card on the counter of the public demo: it lends the visitor a PC and puts its screen on their phone. */
export function Guide({ stations, copy }: { stations: Station[]; copy?: string }) {
  const [mine, setMine] = useState<string>();
  const free = stations.find(({ kind, status }) => kind === "pc" && status === "free")?.id;
  if (!mine && free) setMine(free); // the first one that was free, also after somebody sat down there
  if (!mine) return null;

  const url = `${location.origin}/kiosk/${mine}${copy ? `?copy=${copy}` : ""}`;
  const on = stations.some(({ id, session }) => id === mine && session);
  return (
    <aside className="guide">
      <Code text={url} label={`QR code for the screen of ${mine}`} />
      <div>
        <h2>You have the night shift</h2>
        <p>The guests are made up. The database, the live updates and the bills are not.</p>
        <p>
          {on ? (
            <>
              <b>{mine}</b> is on, and its screen counts down. Press End and it locks again.
            </>
          ) : (
            <>
              <b>{mine}</b> is yours. Hold its screen in your hand, then press Start.
            </>
          )}
        </p>
        <p className="links">
          <a href={url} target="_blank" rel="noreferrer">
            Open the screen of {mine}
          </a>
          <a href="https://github.com/Cengizbey-m/LANdlord">Code on GitHub</a>
        </p>
      </div>
    </aside>
  );
}

function Code({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { border: 0 });
  const dots = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : []))).join("");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <path d={dots} />
    </svg>
  );
}
