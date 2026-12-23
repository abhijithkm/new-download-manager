import { browserName, wire } from './wire'

// The first thing the worker does, so that every listener is registered the moment it starts.
wire(chrome, browserName(navigator.userAgentData?.brands), navigator.userAgent)
