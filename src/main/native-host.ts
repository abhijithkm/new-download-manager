import { relayArgs, runRelay } from './capture/relay'

// The entry a browser starts through host.bat, with the app's own exe running as
// plain Node. Nothing here, and nothing it imports, may need Electron: a plain
// Node start has no such module.
runRelay({
  ...relayArgs(process.argv),
  input: process.stdin,
  output: process.stdout,
  exit: (code) => process.exit(code)
})
