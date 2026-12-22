import { contextBridge } from 'electron'

// This preload runs sandboxed, so it may require nothing but 'electron'.
// The real API arrives with the IPC wiring.
contextBridge.exposeInMainWorld('api', {})
