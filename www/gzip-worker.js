// Compresses autosaves off the page's thread: browsers run CompressionStream where it is called, and tens of megabytes
// would freeze a phone for seconds after every command.
onmessage = async (e) => {
  const { n, bytes } = e.data;
  try {
    const gz = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    postMessage({ n, gz }, [gz]);
  } catch (err) { postMessage({ n, error: String(err) }); }
};
