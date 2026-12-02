import { ImageResponse } from "next/og";
import { BRAND } from "@/lib/brand";

/**
 * Social share image (DIRECTION-V3 7.1): the ink stage, the mark and wordmark, the promise, and one row
 * of the signature dot grid lit partway in chartreuse. An image cannot read CSS variables, so the token
 * values from app/globals.css (--rail, --brand, --rail-ink, --rail-muted, --stage-dot) are copied here.
 */
export const alt = `${BRAND.name}: ${BRAND.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const RAIL = "#111210"; // --rail
const BRAND_FILL = "#d4ff1f"; // --brand
const INK = "#0f100d"; // --on-brand
const RAIL_INK = "#f3f4ef"; // --rail-ink
const RAIL_MUTED = "#9c9e95"; // --rail-muted
const DOT = "rgba(255,255,255,0.08)"; // --stage-dot

const LOGO_S_PATH = "M11.5 7H23v4.5h-9.5v2.25H23v8.75L20.5 25H9v-4.5h9.5v-2.25H9V9.5Z";

function DotRow({ lit, y }: { lit: number; y: number }) {
  return (
    <div style={{ position: "absolute", left: 80, top: y, display: "flex", gap: 10 }}>
      {Array.from({ length: 52 }, (_, i) => (
        <div key={i} style={{ width: 10, height: 10, borderRadius: 10, background: i < lit ? BRAND_FILL : DOT }} />
      ))}
    </div>
  );
}

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: RAIL, color: RAIL_INK }}>
        <DotRow lit={0} y={420} />
        <DotRow lit={19} y={440} />
        <DotRow lit={0} y={460} />
        <div style={{ position: "absolute", left: 80, top: 80, display: "flex", alignItems: "center", gap: 18 }}>
          <div style={{ width: 64, height: 64, borderRadius: 14, background: BRAND_FILL, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="64" height="64" viewBox="4 4 24 24">
              <path d={LOGO_S_PATH} fill={INK} />
            </svg>
          </div>
          <div style={{ display: "flex", fontSize: 44, letterSpacing: -1 }}>{BRAND.name}</div>
        </div>
        <div style={{ position: "absolute", left: 80, top: 210, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 76, letterSpacing: -2.5, lineHeight: 1.05 }}>{BRAND.tagline}</div>
          <div style={{ display: "flex", marginTop: 18, fontSize: 30, color: RAIL_MUTED }}>Recurring buys of Robinhood stock tokens, in a vault only you control.</div>
        </div>
      </div>
    ),
    size,
  );
}
