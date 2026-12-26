/**
 * The standalone storage-scan worker was removed (P1 #10).
 *
 * Storage scans need the live SSH connection, which only exists in the API
 * process. A separate worker process therefore failed every scan with
 * NOT_CONNECTED. Scans now run in-process in the API (see
 * services/jobs.service.js enqueueStorageScan), so there is nothing for a
 * standalone worker to do. This entrypoint remains only to fail loudly
 * with an explanation instead of silently consuming jobs it cannot run.
 *
 * Do not run `npm run worker` in production; if a systemd unit or process
 * manager still starts it, remove/disable that unit.
 */
console.error(
  'FilePilot storage scans now run inside the API process; ' +
    'the standalone worker is obsolete and must not be run. ' +
    'Remove any service/process that starts src/Worker.js.'
);
process.exit(1);
