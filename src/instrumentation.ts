export async function register() {
  if (
    process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.NEXT_PHASE !== 'phase-production-build' &&
    process.env.AIRLINK_AUTO_START !== 'false' &&
    process.env.VERCEL !== '1' &&
    !process.argv.includes('build')
  ) {
    const { ensureRelayRunning } = await import('@/lib/deviceLink/relayControl');
    void ensureRelayRunning().catch(() => {
      // ignore startup error; UI can retry manually
    });
  }
}
