import { ImageResponse } from "next/og";
import { BRAND } from "@/lib/brand";

/**
 * Social share image (Neon Block): chartreuse block lettering with a heavy black outline and a hard
 * offset shadow, on cobalt. An image cannot read CSS variables, so the token values from
 * app/globals.css (--brand, --cobalt, --ink) are copied here.
 *
 * The bundled image font has one weight, so the block letters are built from three stacked copies:
 * a black shadow (down and right), a thick black outline, and the chartreuse letters thickened with a
 * stroke in their own colour.
 */
export const alt = `${BRAND.name}: ${BRAND.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BRAND_FILL = "#d4ff1f"; // --brand
const COBALT = "#1f3bff"; // --cobalt
const INK = "#0b0b0b"; // --ink

function Word({ color, stroke, x, y }: { color: string; stroke: number; x: number; y: number }) {
  return (
    <div style={{ position: "absolute", left: x, top: y, display: "flex", fontSize: 230, letterSpacing: 4, lineHeight: 1, color, WebkitTextStroke: `${stroke}px ${color}` }}>
      {BRAND.name}
    </div>
  );
}

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", background: COBALT }}>
        <div style={{ position: "relative", display: "flex", width: 900, height: 260 }}>
          <Word color={INK} stroke={34} x={34} y={34} />
          <Word color={INK} stroke={34} x={20} y={20} />
          <Word color={BRAND_FILL} stroke={14} x={20} y={20} />
        </div>
        <div
          style={{
            display: "flex",
            marginTop: 70,
            padding: "18px 36px",
            background: BRAND_FILL,
            color: INK,
            border: `6px solid ${INK}`,
            boxShadow: `10px 10px 0 ${INK}`,
            fontSize: 48,
            WebkitTextStroke: `1.5px ${INK}`,
          }}
        >
          {BRAND.tagline}
        </div>
      </div>
    ),
    size,
  );
}
