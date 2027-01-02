export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  (await import('./lib/admin/autopilot')).startAutopilot();
  (await import('./lib/admin/reviewImport')).startReviewImport();
}
