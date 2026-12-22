// Web always uses the Pro server. Keep native SQLite, camera and listener modules
// out of Metro's web graph, including SQLite's optional WASM worker.
import type { createClient } from './api';
export function createDeviceClient():ReturnType<typeof createClient> {
  throw Error('Esta edición necesita la aplicación para Android.');
}
export function resumeDevice(_id: string):()=>void { return () => {}; }
