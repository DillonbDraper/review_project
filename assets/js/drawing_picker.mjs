// The bundled RGB web component owns color selection. Native popover behavior
// handles dismissal; this adapter only mounts, updates and releases the element.
export function createDrawingPicker(env) {
  let host,picker,listener,version=0;
  const remove=()=>{
    version++;if(picker&&listener)picker.removeEventListener('color-changed',listener);
    picker?.remove();picker=null;host=null;
  };
  return {
    async configure(rgb){
      const next=env.document.getElementById('drawing-rgb-host');
      if(next===host){if(picker)picker.color=rgb;return;}
      remove();if(!next)return;
      host=next;const expected=version;
      await import('../vendor/vanilla-colorful/rgb-color-picker.js');
      if(expected!==version||!host.isConnected)return;
      picker=env.document.createElement('rgb-color-picker');picker.id='drawing-rgb-picker';picker.color=rgb;
      listener=event=>env.Hologram?.dispatchAction('drawing_color','video-panel',{rgb:event.detail.value});
      picker.addEventListener('color-changed',listener);host.append(picker);
    },
    detach(){if(host&&!host.isConnected)remove();},remove,
  };
}
