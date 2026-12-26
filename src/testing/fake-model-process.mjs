/**
 * Stands in for src/search/model-process.ts. The first argument selects what goes wrong.
 */

const mode = process.argv[2];

process.on('disconnect', () => process.exit(0));
process.on('message', ({ id, text }) => {
  if (text.includes('crash')) process.exit(7);
  if (text.includes('bad')) process.send({ type: 'error', id, message: 'bad text' });
  else process.send({ type: 'vector', id, vector: Float32Array.from([text.length, process.pid]) });
});

if (mode === 'fails') {
  process.send({ type: 'failed', message: 'no network' }, () => process.exit(1));
} else if (mode !== 'hangs') {
  process.send({ type: 'progress', percent: 40 });
  process.send({ type: 'ready' });
}
