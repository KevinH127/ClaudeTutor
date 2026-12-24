import { instance, type Viz } from "@viz-js/viz";
import { useEffect, useState } from "react";

const look = {
  graphAttributes: { bgcolor: "transparent", fontname: "Helvetica", nodesep: 0.5, ranksep: 0.7 },
  nodeAttributes: { shape: "circle", fontname: "Helvetica", fontsize: 16, penwidth: 1.4 },
  edgeAttributes: { fontname: "Helvetica", fontsize: 15, penwidth: 1.2, arrowsize: 0.8 },
};

let viz: Promise<Viz> | undefined;

async function draw(kind: "dot" | "svg", source: string): Promise<string> {
  if (kind === "dot") return (await (viz ??= instance())).renderString(source, { format: "svg", ...look });
  if (!/<svg[\s>][\s\S]*<\/svg>\s*$/.test(source)) throw new Error("The picture is incomplete.");
  const tag = /<svg[^>]*>/.exec(source)![0];
  const box = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(tag);
  let extra = "";
  if (!tag.includes("xmlns=")) extra += ' xmlns="http://www.w3.org/2000/svg"';
  if (box && !/\s(width|height)=/.test(tag)) extra += ` width="${box[1]}" height="${box[2]}"`;
  return source.replace("<svg", `<svg${extra}`);
}

/** Shown as an image, so nothing inside a picture can run or load anything. `drafting` means it's still being written. */
export function Diagram({ kind, source, drafting }: { kind: "dot" | "svg"; source: string; drafting: boolean }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    draw(kind, source).then(
      (s) => {
        if (stopped) return;
        setSvg(s);
        setFailed(false);
      },
      () => {
        if (stopped) return;
        setSvg(null);
        setFailed(true);
      },
    );
    return () => {
      stopped = true;
    };
  }, [kind, source]);

  if (svg)
    return (
      <div className="diagram">
        <img alt="Diagram" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} />
      </div>
    );
  if (!failed || drafting) return <div className="diagram drafting">Drawing…</div>;
  return (
    <div>
      <p className="diagram-problem">This diagram couldn't be drawn. Ask Claude to draw it again.</p>
      <pre>{source}</pre>
    </div>
  );
}
