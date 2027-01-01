import { provideSimulationCapture } from "./simulation-capture-support";
import { simulationCaptureChunks } from "./simulation-capture-transport";
import { captureSimulationScene } from "./simulation-scene-capture";

/** Imported for its effect, by the editor alone: a runtime loaded beside it can capture a Simulation. */
provideSimulationCapture({ capture: captureSimulationScene, chunks: simulationCaptureChunks });
