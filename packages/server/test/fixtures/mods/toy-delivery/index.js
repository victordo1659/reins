// The toy delivery: records each call in globalThis.__toyDeliveries. Target `hang` waits for the signal, `throw` throws.
export default function activate(api) {
  api.registerDelivery(async (job, run, target, signal) => {
    (globalThis.__toyDeliveries ??= []).push({ job, run, target });
    if (target === 'throw') throw new Error('the channel is closed');
    if (target === 'hang') await new Promise((resolve) => signal.addEventListener('abort', resolve));
  });
}
