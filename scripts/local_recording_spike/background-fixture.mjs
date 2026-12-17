// Automation only: camera motion must not itself depend on a visible tab's rAF.
// The old fixture still supplies peer observation/calibration helpers.
export function installBackgroundDevices() {
  const state = globalThis.__recordingFixture;
  navigator.mediaDevices.getUserMedia = async request => {
    (state.requests||=[]).push({audio:!!request.audio,video:!!request.video});
    const tracks = [];
    if (request.video) {
      const {frameClock,canvasStream} = await import('/__local_recording/frame-clock.mjs');
      const canvas = document.createElement('canvas');canvas.width=320;canvas.height=180;
      const ctx=canvas.getContext('2d'),capture=canvasStream(canvas),track=capture.stream.getVideoTracks()[0];
      const paint=()=>{
        ctx.fillStyle='#163247';ctx.fillRect(0,0,320,180);
        const counter=Math.floor(state.elapsed()/10);
        for(let bit=0;bit<20;bit++){ctx.fillStyle=(counter>>bit)&1?'white':'black';ctx.fillRect(bit*10,0,10,18);}
        ctx.fillStyle='#75e8bc';ctx.font='bold 18px sans-serif';ctx.fillText('SYNTHETIC PARTICIPANT',12,55);
        ctx.font='28px monospace';ctx.fillText((state.elapsed()/1000).toFixed(2)+'s',12,100);
        ctx.fillStyle='#f3bb68';ctx.fillRect(12+counter%240,140,20,20);capture.requestFrame();
      };
      // A real camera's capture promise provides a usable source. Seed the
      // synthetic canvas before returning it, then keep updating in the worker.
      paint();const stopClock=frameClock(paint);
      const stop=track.stop.bind(track);track.stop=()=>{stopClock();stop();};tracks.push(track);
    }
    if (request.audio) {
      const context=new AudioContext({sampleRate:48000});await context.resume();
      const oscillator=context.createOscillator(),gain=context.createGain(),out=context.createMediaStreamDestination();
      oscillator.frequency.value=state.frequency||440;gain.gain.value=.06;oscillator.connect(gain).connect(out);oscillator.start();
      const track=out.stream.getAudioTracks()[0],stop=track.stop.bind(track);
      track.stop=()=>{oscillator.stop();context.close();stop();};state.audio=context;tracks.push(track);
    }
    const stream=new MediaStream(tracks);state.streams.push(stream);return stream;
  };
}
