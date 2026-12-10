// Continuous profiling with Grafana Pyroscope (CPU + heap), preloaded before the app:
//   NODE_OPTIONS="--require ./src/profiling.cjs"
// CommonJS on purpose: --require runs before the ESM app is loaded, so the profiler
// sees startup too. It is a no-op unless PYROSCOPE_SERVER_ADDRESS is set, so local
// runs and `npm test` are unaffected.
//
// In the cluster the address is the Alloy receiver (pyroscope.receive_http on :9999),
// the same path bookmarked-server uses; Alloy forwards to Pyroscope. Profiles appear
// as service_name="portfolio-api", next to the eBPF ones ("ebpf/default/portfolio-api"),
// but with JavaScript function names and heap (memory) profiles, which eBPF cannot give.

const address = process.env.PYROSCOPE_SERVER_ADDRESS;
// The image starts with `npm start`, and NODE_OPTIONS reaches npm's own Node process
// too; profile only the app process, not the npm wrapper.
const isNpmWrapper = /npm-cli\.js$|[\\/]npm$/.test(process.argv[1] || '');

if (address && !isNpmWrapper) {
  try {
    const Pyroscope = require('@pyroscope/nodejs');
    const tags = { env: process.env.NODE_ENV || 'development' };
    if (process.env.POD_NAME) tags.pod = process.env.POD_NAME;
    if (process.env.NODE_NAME) tags.node = process.env.NODE_NAME;

    Pyroscope.init({
      serverAddress: address,
      appName: process.env.PYROSCOPE_APPLICATION_NAME || 'portfolio-api',
      tags,
      // CPU time is off by default in the wall profiler; without it there is no CPU profile.
      wall: { collectCpuTime: true },
    });
    Pyroscope.start();
  } catch (err) {
    // Never let profiling stop the API from starting.
    console.warn(`[profiling] Pyroscope disabled: ${err && err.message ? err.message : err}`);
  }
}
