import { fractalNoise2D } from "./noise.js";

type ReliefKind = "ridge" | "basin" | "hills" | "lowland";
interface ReliefFeature {
  x: number; y: number; radiusX: number; radiusY: number;
  angle: number; strength: number; kind: ReliefKind;
}

/** Seeded tile-scale ridges, basins, hill clusters and lowlands. */
export function buildRegionalRelief(width: number, height: number, seed: number): Float32Array {
  let state = (seed ^ 0x6d2b79f5) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const count = Math.max(2, Math.min(48, Math.round(width * height / 2800)));
  const features: ReliefFeature[] = [];
  for (let i = 0; i < count; i += 1) {
    const pick = random();
    const kind: ReliefKind = pick < 0.34 ? "ridge" : pick < 0.57 ? "basin" : pick < 0.83 ? "hills" : "lowland";
    const longAxis = 12 + random() * Math.min(58, Math.max(width, height) * 0.48);
    const shortAxis = kind === "ridge" ? 3.5 + random() * 5.5 : 6 + random() * Math.min(20, Math.max(width, height) * 0.18);
    const elongated = kind === "ridge" || kind === "basin";
    features.push({
      x: random() * Math.max(1, width - 1), y: random() * Math.max(1, height - 1),
      radiusX: elongated ? longAxis : shortAxis * (0.8 + random() * 0.7),
      radiusY: elongated ? shortAxis : shortAxis * (0.8 + random() * 0.7),
      angle: random() * Math.PI,
      strength: kind === "ridge" ? 0.13 + random() * 0.11 : kind === "basin" ? 0.10 + random() * 0.09 : kind === "hills" ? 0.07 + random() * 0.07 : 0.08 + random() * 0.07,
      kind,
    });
  }
  const field = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let relief = 0;
    for (const feature of features) {
      const dx = x - feature.x; const dy = y - feature.y;
      const cos = Math.cos(feature.angle); const sin = Math.sin(feature.angle);
      const along = (dx * cos + dy * sin) / feature.radiusX;
      const across = (-dx * sin + dy * cos) / feature.radiusY;
      const distance = along * along + across * across;
      if (distance > 5.5) continue;
      const influence = Math.exp(-distance * (feature.kind === "ridge" ? 1.15 : 0.82));
      relief += (feature.kind === "ridge" || feature.kind === "hills" ? 1 : -1) * feature.strength * influence;
    }
    const nx = x / Math.max(1, width - 1); const ny = y / Math.max(1, height - 1);
    const breakup = (fractalNoise2D(nx * 7.5 + 4.2, ny * 7.5 - 8.6, seed ^ 0x3c6ef372, 2, 0.55) - 0.5) * 0.035;
    field[y * width + x] = relief + breakup;
  }
  return field;
}
