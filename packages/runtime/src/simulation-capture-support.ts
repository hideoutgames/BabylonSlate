import type { SimulationSceneCaptureInput, SimulationSceneCaptureResult } from "./simulation-scene-capture";

/** The final capture of a Simulation and its transport, which only the editor asks for. */
export interface SimulationCaptureSupport {
  capture(input: SimulationSceneCaptureInput): SimulationSceneCaptureResult;
  chunks(value: unknown): Iterable<Uint8Array>;
}

let support: SimulationCaptureSupport | null = null;

/** Loading `@haptic/runtime/simulation-capture` calls this: the editor's page and its game worker do, a game never. */
export function provideSimulationCapture(provided: SimulationCaptureSupport): void {
  support = provided;
}

export function simulationCaptureSupport(): SimulationCaptureSupport | null {
  return support;
}
