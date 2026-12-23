/**
 * The Skybox's Atmosphere: how sunlight scatters in a planet's air, computed on the CPU into one small table the sky's
 * shader reads. Single scattering is integrated along each view ray; every further bounce comes from a multiple
 * scattering table (Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique", 2020), so the
 * horizon and a low sun keep the light single scattering alone loses. Lengths are kilometres.
 *
 * Radiance is relative to the sunlight that reaches the ground: a table value times the sun light's intensity is the
 * radiance the sky shows, on the scale the lights use (a light of intensity I gives a white surface facing it I / π).
 *
 * The CPU computes it, not a shader: the table is the same on every GPU, a unit test can read it, and a load links no
 * program for it. A new sun height recomputes the sky table alone; the air's own tables stay.
 */

type Rgb = [number, number, number];

/** What a Skybox's Atmosphere may change, as its component stores it. */
export interface SkyAtmosphereSettings {
  /** How much haze (dust and moisture) the air holds: 1 is a clear day. */
  haze: number;
  /** How much of the engine sky pictures' clouds shows, 0 (a clear sky) to 1. */
  clouds: number;
  /** The colour of the ground below the horizon, linear: it shows there and bounces light back up. */
  groundColor: Rgb;
}

export const SKY_ATMOSPHERE_LIMITS = { haze: [0, 10], clouds: [0, 1] } as const;

export const DEFAULT_SKY_ATMOSPHERE: Readonly<SkyAtmosphereSettings> = { haze: 1, clouds: 1, groundColor: [0.25, 0.3, 0.37] };

const GROUND_RADIUS = 6360;
const TOP_RADIUS = 6460;
/** Scattering at sea level per kilometre (red, green, blue) and how fast each thins with height. */
const RAYLEIGH: Rgb = [5.802e-3, 13.558e-3, 33.1e-3];
const RAYLEIGH_HEIGHT = 8;
/** At haze 1: an ordinary clear day's aerosol, about 0.04 optical depth straight up. */
const MIE_SCATTERING = 3e-2;
const MIE_EXTINCTION = 3.33e-2;
const MIE_HEIGHT = 1.2;
/** Haze scatters light mostly forwards: the glow around the sun. */
export const SKY_HAZE_ANISOTROPY = 0.8;
/** The glow's share of its computed light: whole, it would white out a tenth of the sky around the sun. */
const HAZE_GLOW = 0.4;
/** Ozone only absorbs, mostly green and red, in a layer 25 km up: it keeps a twilight zenith blue. */
const OZONE: Rgb = [0.65e-3, 1.881e-3, 0.085e-3];

/** The height the sky is seen from: a little above a game's own ground. */
const VIEW_HEIGHT = 0.2;

const TRANSMITTANCE_WIDTH = 48;
const TRANSMITTANCE_HEIGHT = 16;
const MULTIPLE_WIDTH = 16;
const MULTIPLE_HEIGHT = 8;

/** The sky table: the azimuth from the sun (0 to π, the sky being symmetric about it) by the elevation. */
export const SKY_TABLE_WIDTH = 24;
export const SKY_TABLE_HEIGHT = 96;

const saturate = (value: number) => Math.min(1, Math.max(0, value));

/** The distance from radius `r` along the cosine `mu` to the atmosphere's top. */
function distanceToTop(r: number, mu: number): number {
  return Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + TOP_RADIUS * TOP_RADIUS)));
}

/** The distance from radius `r` along `mu` to the ground, or -1 where the ray misses it. */
function distanceToGround(r: number, mu: number): number {
  const discriminant = r * r * (mu * mu - 1) + GROUND_RADIUS * GROUND_RADIUS;
  if (mu >= 0 || discriminant < 0) return -1;
  return Math.max(0, -r * mu - Math.sqrt(discriminant));
}

function phaseRayleigh(cosine: number): number {
  return (3 / (16 * Math.PI)) * (1 + cosine * cosine);
}

/** How strongly haze scatters light towards the eye at `cosine` from the sun (Cornette-Shanks); the sky's shader has the same. */
export function skyHazePhase(cosine: number): number {
  const g = SKY_HAZE_ANISOTROPY, g2 = g * g;
  return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + cosine * cosine))) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * cosine, 1.5));
}

/** The two tables that depend on the air alone, not on where the sun is. */
interface AirTables {
  haze: number;
  transmittance: Float32Array;
  multiple: Float32Array;
}

/** Extinction and scattering at a height, into `medium`: extinction rgb, Rayleigh scattering rgb, Mie scattering. */
const medium = new Float64Array(7);
function readMedium(height: number, haze: number): void {
  const rayleigh = Math.exp(-height / RAYLEIGH_HEIGHT);
  const mie = Math.exp(-height / MIE_HEIGHT) * haze;
  const ozone = Math.max(0, 1 - Math.abs(height - 25) / 15);
  for (let c = 0; c < 3; c++) {
    const scattered = RAYLEIGH[c]! * rayleigh;
    medium[c] = scattered + MIE_EXTINCTION * mie + OZONE[c]! * ozone;
    medium[3 + c] = scattered;
  }
  medium[6] = MIE_SCATTERING * mie;
}

const HORIZON = Math.sqrt(TOP_RADIUS * TOP_RADIUS - GROUND_RADIUS * GROUND_RADIUS);

/** How much of each colour of light survives from the top of the air down to each height, for each sun angle. */
function transmittanceTable(haze: number): Float32Array {
  const table = new Float32Array(TRANSMITTANCE_WIDTH * TRANSMITTANCE_HEIGHT * 3);
  const steps = 32;
  for (let y = 0; y < TRANSMITTANCE_HEIGHT; y++) {
    const rho = (HORIZON * y) / (TRANSMITTANCE_HEIGHT - 1);
    const r = Math.sqrt(rho * rho + GROUND_RADIUS * GROUND_RADIUS);
    const nearest = TOP_RADIUS - r, farthest = rho + HORIZON;
    for (let x = 0; x < TRANSMITTANCE_WIDTH; x++) {
      const d = nearest + (x / (TRANSMITTANCE_WIDTH - 1)) * (farthest - nearest);
      const mu = d === 0 ? 1 : Math.min(1, Math.max(-1, (HORIZON * HORIZON - rho * rho - d * d) / (2 * r * d)));
      const depth = [0, 0, 0];
      const dt = d / steps;
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) * dt;
        readMedium(Math.sqrt(r * r + t * t + 2 * r * t * mu) - GROUND_RADIUS, haze);
        for (let c = 0; c < 3; c++) depth[c]! += medium[c]! * dt;
      }
      for (let c = 0; c < 3; c++) table[(y * TRANSMITTANCE_WIDTH + x) * 3 + c] = Math.exp(-depth[c]!);
    }
  }
  return table;
}

/** Bilinear read of an RGB table at (`u`, `v`) in 0 to 1 over its texel centres. */
function readTable(table: Float32Array, width: number, height: number, u: number, v: number, out: Float64Array): void {
  const x = saturate(u) * (width - 1), y = saturate(v) * (height - 1);
  const x0 = Math.min(width - 2, Math.floor(x)), y0 = Math.min(height - 2, Math.floor(y));
  const fx = x - x0, fy = y - y0;
  const a = (y0 * width + x0) * 3, b = a + 3, c = a + width * 3, d = c + 3;
  for (let k = 0; k < 3; k++)
    out[k] = (table[a + k]! * (1 - fx) + table[b + k]! * fx) * (1 - fy) + (table[c + k]! * (1 - fx) + table[d + k]! * fx) * fy;
}

/** The sunlight reaching radius `r` with the sun at `mu` there: none below the horizon, fading over the sun's own size. */
function sunTransmittance(air: AirTables, r: number, mu: number, out: Float64Array): void {
  const horizon = -Math.sqrt(Math.max(0, 1 - (GROUND_RADIUS / r) ** 2));
  const visible = saturate((mu - horizon) / 0.0093 + 0.5);
  if (visible === 0) {
    out[0] = out[1] = out[2] = 0;
    return;
  }
  const above = Math.max(mu, horizon);
  const rho = Math.sqrt(Math.max(0, r * r - GROUND_RADIUS * GROUND_RADIUS));
  const nearest = TOP_RADIUS - r, farthest = rho + HORIZON;
  readTable(air.transmittance, TRANSMITTANCE_WIDTH, TRANSMITTANCE_HEIGHT,
    (distanceToTop(r, above) - nearest) / Math.max(1e-6, farthest - nearest), rho / HORIZON, out);
  for (let c = 0; c < 3; c++) out[c]! *= visible;
}

const sunScratch = new Float64Array(3);
const multipleScratch = new Float64Array(3);

/** Light that scattered twice or more, per unit of sunlight, for each sun angle and height (Hillaire's table). */
function multipleScatteringTable(air: AirTables, albedo: Rgb): Float32Array {
  const table = new Float32Array(MULTIPLE_WIDTH * MULTIPLE_HEIGHT * 3);
  const directions = 6, steps = 10;
  for (let y = 0; y < MULTIPLE_HEIGHT; y++) {
    const r = GROUND_RADIUS + 0.01 + ((TOP_RADIUS - GROUND_RADIUS - 0.02) * y) / (MULTIPLE_HEIGHT - 1);
    for (let x = 0; x < MULTIPLE_WIDTH; x++) {
      const muSun = -1 + (2 * x) / (MULTIPLE_WIDTH - 1);
      const sunX = Math.sqrt(Math.max(0, 1 - muSun * muSun));
      const light = [0, 0, 0], transfer = [0, 0, 0];
      for (let i = 0; i < directions; i++) {
        const mu = -1 + (2 * (i + 0.5)) / directions, sine = Math.sqrt(1 - mu * mu);
        for (let j = 0; j < directions; j++) {
          const cosineSun = sine * Math.cos((2 * Math.PI * (j + 0.5)) / directions) * sunX + mu * muSun;
          const ground = distanceToGround(r, mu);
          const length = ground >= 0 ? ground : distanceToTop(r, mu);
          const dt = length / steps;
          const through = [1, 1, 1];
          for (let s = 0; s < steps; s++) {
            const t = (s + 0.5) * dt;
            const radius = Math.sqrt(r * r + t * t + 2 * r * t * mu);
            readMedium(radius - GROUND_RADIUS, air.haze);
            sunTransmittance(air, radius, (r * muSun + t * cosineSun) / radius, sunScratch);
            for (let c = 0; c < 3; c++) {
              const scattering = medium[3 + c]! + medium[6]!, extinction = Math.max(1e-9, medium[c]!);
              const kept = Math.exp(-extinction * dt), share = (scattering * (1 - kept)) / extinction;
              light[c]! += (through[c]! * share * sunScratch[c]!) / (4 * Math.PI);
              transfer[c]! += through[c]! * share;
              through[c]! *= kept;
            }
          }
          if (ground >= 0) {
            const lit = Math.max(0, (r * muSun + ground * cosineSun) / GROUND_RADIUS);
            sunTransmittance(air, GROUND_RADIUS + 0.001, lit, sunScratch);
            for (let c = 0; c < 3; c++) light[c]! += (through[c]! * sunScratch[c]! * lit * albedo[c]!) / Math.PI;
          }
        }
      }
      const samples = directions * directions;
      for (let c = 0; c < 3; c++)
        table[(y * MULTIPLE_WIDTH + x) * 3 + c] = light[c]! / samples / (1 - Math.min(0.99, transfer[c]! / samples));
    }
  }
  return table;
}

let airCache: { key: string; tables: AirTables } | null = null;

function airTables(settings: SkyAtmosphereSettings): AirTables {
  const key = `${settings.haze}:${settings.groundColor.join(",")}`;
  if (airCache?.key === key) return airCache.tables;
  const tables: AirTables = { haze: settings.haze, transmittance: transmittanceTable(settings.haze), multiple: new Float32Array(0) };
  tables.multiple = multipleScatteringTable(tables, settings.groundColor);
  airCache = { key, tables };
  return tables;
}

/** The elevation (radians) row `v` (0 to 1) of the sky table holds: more rows near the horizon, where the sky changes most. */
export function skyTableElevation(v: number): number {
  const centred = 2 * v - 1;
  return Math.sign(centred) * centred * centred * (Math.PI / 2);
}

/** The sky a table was computed for, with the light that comes with it. */
export interface SkyTable {
  /**
   * RGB radiance per unit of sun light intensity, two tables of `SKY_TABLE_WIDTH` × `SKY_TABLE_HEIGHT` (bottom row
   * straight down): what the air and the ground show, then what haze shows before its phase (`skyHazePhase`), whose
   * glow around the sun is too sharp for the table's texels.
   */
  data: Float32Array;
  /** What the air leaves of the sunlight at the ground, relative to a sun 45° up: the sun's colour as it sets. */
  sun: Rgb;
  /** The light the whole sky gives level ground (irradiance per unit of sun light intensity). */
  skyIrradiance: Rgb;
}

/** The elevation at which the sun shows its light's own colour. */
const REFERENCE_SINE = Math.SQRT1_2;
/**
 * Brightens the computed sky over the sunlight it scatters. An eye adapts to a sky a camera at the sunlit ground's
 * exposure would show nearly black overhead; shade lit by it keeps its detail.
 */
const SKY_BRIGHTNESS = 2.4;
/** Steps along a view ray; they grow with distance, since the dense air near the eye holds most of the detail. */
const SKY_STEPS = 24;

/**
 * The sky for a sun at `sunSine` (the sine of its elevation). The sun's light at the ground is one unit of intensity
 * for a sun 45° up, so an authored light keeps its own colour and strength there and reddens and dims as it sets.
 */
export function computeSkyTable(settings: SkyAtmosphereSettings, sunSine: number): SkyTable {
  return beginSkyTable(settings, sunSine)(SKY_TABLE_HEIGHT)!;
}

/** The light at the ground of a sun at `sunSine`, as it is and relative to the reference sun (`SkyTable.sun`). */
function sunAtGround(air: AirTables, sunSine: number): { ground: Rgb; reference: Rgb; sun: Rgb } {
  sunTransmittance(air, GROUND_RADIUS + 0.001, REFERENCE_SINE, sunScratch);
  const reference: Rgb = [sunScratch[0]!, sunScratch[1]!, sunScratch[2]!];
  sunTransmittance(air, GROUND_RADIUS + 0.001, sunSine, sunScratch);
  const ground: Rgb = [sunScratch[0]!, sunScratch[1]!, sunScratch[2]!];
  return { ground, reference, sun: reference.map((value, c) => ground[c]! / Math.max(1e-6, value)) as Rgb };
}

/** `SkyTable.sun` alone, for a sun whose table is still being computed. */
export function skySunColor(settings: SkyAtmosphereSettings, sunSine: number): Rgb {
  return sunAtGround(airTables(settings), sunSine).sun;
}

/** `computeSkyTable` in parts: each call computes that many more of its `SKY_TABLE_HEIGHT` rows, the last returns it. */
export function beginSkyTable(settings: SkyAtmosphereSettings, sunSine: number): (rows: number) => SkyTable | null {
  const air = airTables(settings), { groundColor } = settings;
  const muSun = Math.min(1, Math.max(-1, sunSine)), sunX = Math.sqrt(Math.max(0, 1 - muSun * muSun));
  const { ground: groundSun, reference, sun } = sunAtGround(air, muSun);
  // Sunlight above the air that leaves one unit of brightness at the ground for the reference sun.
  const above = 1 / Math.max(1e-6, 0.2126 * reference[0] + 0.7152 * reference[1] + 0.0722 * reference[2]);
  const texels = SKY_TABLE_WIDTH * SKY_TABLE_HEIGHT;
  const data = new Float32Array(texels * 2 * 3);
  const r = GROUND_RADIUS + VIEW_HEIGHT;
  const skyIrradiance: Rgb = [0, 0, 0];
  const through = new Float64Array(3);
  const lastRow = SKY_TABLE_HEIGHT - 1, lastColumn = SKY_TABLE_WIDTH - 1;
  // From the top down, so the sky's light on the ground is known where the ground shows.
  const computeRow = (y: number) => {
    const elevation = skyTableElevation(y / lastRow);
    const mu = Math.sin(elevation), sine = Math.cos(elevation);
    const ground = distanceToGround(r, mu);
    const length = ground >= 0 ? ground : distanceToTop(r, mu);
    // The level surface's cosine-weighted share of the row's band of sky.
    const top = Math.sin(skyTableElevation(Math.min(1, (y + 0.5) / lastRow)));
    const bottom = Math.sin(Math.max(0, skyTableElevation(Math.max(0, (y - 0.5) / lastRow))));
    const band = elevation > 0 ? (top * top - bottom * bottom) * (Math.PI / lastColumn) : 0;
    for (let x = 0; x < SKY_TABLE_WIDTH; x++) {
      const cosineSun = sine * Math.cos((Math.PI * x) / lastColumn) * sunX + mu * muSun;
      const rayleigh = phaseRayleigh(cosineSun), haze = skyHazePhase(cosineSun);
      const at = (y * SKY_TABLE_WIDTH + x) * 3, hazeAt = at + texels * 3;
      through[0] = through[1] = through[2] = 1;
      let previous = 0;
      for (let s = 1; s <= SKY_STEPS; s++) {
        const end = length * (s / SKY_STEPS) ** 2, dt = end - previous, t = previous + 0.5 * dt;
        previous = end;
        const radius = Math.sqrt(r * r + t * t + 2 * r * t * mu);
        const muAt = (r * muSun + t * cosineSun) / radius;
        sunTransmittance(air, radius, muAt, sunScratch);
        readTable(air.multiple, MULTIPLE_WIDTH, MULTIPLE_HEIGHT, (muAt + 1) / 2, (radius - GROUND_RADIUS) / (TOP_RADIUS - GROUND_RADIUS), multipleScratch);
        readMedium(radius - GROUND_RADIUS, air.haze);
        const mie = medium[6]!;
        for (let c = 0; c < 3; c++) {
          const extinction = Math.max(1e-9, medium[c]!), kept = Math.exp(-extinction * dt), scattering = medium[3 + c]!;
          const share = ((through[c]! * (1 - kept)) / extinction) * above * SKY_BRIGHTNESS;
          data[at + c]! += share * (sunScratch[c]! * scattering * rayleigh + multipleScratch[c]! * (scattering + mie));
          data[hazeAt + c]! += share * sunScratch[c]! * mie * HAZE_GLOW;
          through[c]! *= kept;
        }
      }
      if (ground >= 0) {
        const lit = Math.max(0, (r * muSun + ground * cosineSun) / GROUND_RADIUS);
        for (let c = 0; c < 3; c++)
          data[at + c]! += (through[c]! * groundColor[c]! * (groundSun[c]! * above * lit + skyIrradiance[c]!)) / Math.PI;
      }
      if (band > 0) {
        const weight = band * (x === 0 || x === lastColumn ? 0.5 : 1);
        for (let c = 0; c < 3; c++) skyIrradiance[c]! += (data[at + c]! + data[hazeAt + c]! * haze) * weight;
      }
    }
  };
  let next = lastRow;
  return (rows) => {
    for (const end = Math.max(-1, next - rows); next > end; next--) computeRow(next);
    return next < 0 ? { data, sun, skyIrradiance } : null;
  };
}

/** The radiance `table` shows towards `elevation` at `azimuth` from the sun (radians), as the sky's shader reads it. */
export function sampleSkyTable(table: SkyTable, sunSine: number, elevation: number, azimuth: number): Rgb {
  const v = 0.5 + 0.5 * Math.sign(elevation) * Math.sqrt(Math.abs(elevation) / (Math.PI / 2));
  const x = (Math.min(Math.PI, Math.abs(azimuth)) / Math.PI) * (SKY_TABLE_WIDTH - 1), y = saturate(v) * (SKY_TABLE_HEIGHT - 1);
  const x0 = Math.min(SKY_TABLE_WIDTH - 2, Math.floor(x)), y0 = Math.min(SKY_TABLE_HEIGHT - 2, Math.floor(y));
  const fx = x - x0, fy = y - y0;
  const cosine = Math.cos(elevation) * Math.cos(azimuth) * Math.sqrt(Math.max(0, 1 - sunSine * sunSine)) + Math.sin(elevation) * sunSine;
  const phase = skyHazePhase(cosine);
  const read = (offset: number, c: number) => {
    const at = (column: number, row: number) => table.data[(offset + row * SKY_TABLE_WIDTH + column) * 3 + c]!;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
  return [0, 1, 2].map((c) => read(0, c) + read(SKY_TABLE_WIDTH * SKY_TABLE_HEIGHT, c) * phase) as Rgb;
}

function number(value: unknown, fallback: number, [min, max]: readonly [number, number]): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function parseSkyAtmosphere(value: unknown): SkyAtmosphereSettings {
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const ground = Array.isArray(source.groundColor) ? source.groundColor : [];
  return {
    haze: number(source.haze, DEFAULT_SKY_ATMOSPHERE.haze, SKY_ATMOSPHERE_LIMITS.haze),
    clouds: number(source.clouds, DEFAULT_SKY_ATMOSPHERE.clouds, SKY_ATMOSPHERE_LIMITS.clouds),
    groundColor: [0, 1, 2].map((c) => number(ground[c], DEFAULT_SKY_ATMOSPHERE.groundColor[c]!, [0, 1])) as Rgb,
  };
}
