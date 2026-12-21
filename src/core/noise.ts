function fade(value: number): number {
  return value * value * value * (value * (value * 6 - 15) + 10);
}

function lerp(a: number, b: number, amount: number): number {
  return a + (b - a) * amount;
}

function latticeHash(x: number, y: number, seed: number): number {
  let value = Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495) ^ seed;
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967295;
}

/** Smooth deterministic value noise in the range [0, 1]. */
export function valueNoise2D(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = fade(x - x0);
  const ty = fade(y - y0);

  const top = lerp(
    latticeHash(x0, y0, seed),
    latticeHash(x0 + 1, y0, seed),
    tx,
  );
  const bottom = lerp(
    latticeHash(x0, y0 + 1, seed),
    latticeHash(x0 + 1, y0 + 1, seed),
    tx,
  );

  return lerp(top, bottom, ty);
}

/** Fractal Brownian motion, normalized to [0, 1]. */
export function fractalNoise2D(
  x: number,
  y: number,
  seed: number,
  octaves = 5,
  persistence = 0.5,
  lacunarity = 2,
): number {
  let amplitude = 1;
  let frequency = 1;
  let total = 0;
  let amplitudeSum = 0;

  for (let octave = 0; octave < octaves; octave += 1) {
    total += valueNoise2D(x * frequency, y * frequency, seed + octave * 1013) * amplitude;
    amplitudeSum += amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }

  return amplitudeSum === 0 ? 0 : total / amplitudeSum;
}
