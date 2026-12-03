// Exercise SIGTERM escalation without importing application code.
process.on('SIGTERM', () => {});
process.stdout.write('ready\n');
setInterval(() => {}, 1000);
