export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') (await import('./lib/admin/autopilot')).startAutopilot();
}
