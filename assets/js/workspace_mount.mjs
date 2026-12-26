// Hologram installs dispatchAction before the initial component registry is ready.
// A slow page bundle can outlast the first animation frame after navigation.
export function afterWorkspaceMount(env, current, ready) {
  const check = () => {
    if (!current()) return;
    if (env.Hologram?.initialPageDigest && !env.Hologram.mountedPage) {
      env.requestAnimationFrame(check);
      return;
    }
    ready();
  };
  env.requestAnimationFrame(check);
}
