// Local-only presentation fixtures. No fake staged file is submitted to the server.
// Prepare a fresh playback_fixture.exs login immediately before each browser run.
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {SpikeBrowser, until} from './lib/spike_browser.mjs';
import {localURL, guestBrowser, verifyUploadDialog, verifyWorkspaceUpload} from './uploaded_video_browser_test.mjs';
const kind = guestBrowser(process.env.BROWSER || 'chrome');
const app = localURL(process.env.APP_URL || 'http://localhost:4481');
const b = await SpikeBrowser.connect(kind);
let context;
try {
  if (kind === 'chrome') context = (await b.send('Target.createBrowserContext')).browserContextId;
  const t = await b.open(app, 'ReviewProjectWeb.Hologram.WatchPage', context);
  await verifyWorkspaceUpload(t);
  const fixture = JSON.parse(await readFile(process.env.PLAYBACK_FIXTURE || '/tmp/review-modal-fixture.json', 'utf8'));
  const url = app + '/users/log-in/' + fixture.login_token;
  if (kind === 'chrome') await b.send('Page.navigate', {url}, t.session);
  else await b.send('browsingContext.navigate', {context: t.context, url, wait: 'complete'});
  await until(() => b.evaluate(t, "!!document.querySelector('.phx-connected #confirmation_form button,.phx-connected #login_form button')"), 'hydrated login');
  // Auth is fixture setup, not the UI under test. Avoid an injected button ID
  // being removed by LiveView's first render in an already signed-in browser.
  await b.evaluate(t, "document.querySelector('#confirmation_form button,#login_form button').click()");
  await until(() => b.evaluate(t, "location.pathname === '/' || location.pathname === '/users/settings'"), 'signed-in redirect');
  await b.navigate(t, app, 'ReviewProjectWeb.Hologram.WatchPage');
  await b.click(t, 'open-create-room');
  await b.setInput(t, 'room-title', 'Upload visual fixture');
  await b.setInput(t, 'host-name', 'Visual host');
  await b.click(t, 'create-room-submit');
  await until(() => b.evaluate(t, "document.getElementById('invitation-dialog')?.open"), 'room');
  await b.click(t, 'close-invitation');
  await b.evaluate(t, `(() => {const original=Hologram.dispatchAction;Hologram.dispatchAction=function(name,target,params){if(name==='upload_status') globalThis.__visualUpload={...params};return original.apply(this,arguments)}})()`);
  await b.click(t, 'upload-video');
  await until(() => b.evaluate(t, '!!globalThis.__visualUpload'), 'upload status correlation');
  console.log(kind, 'idle', await verifyUploadDialog(t, 'idle'));
  const emit = async values => {
    await b.evaluate(t, `Hologram.dispatchAction('upload_status','video-panel',{...__visualUpload,...${JSON.stringify(values)}})`);
    await b.evaluate(t, 'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  await emit({message: 'Uploading and validating…', progress: 42, staged: null});
  console.log(kind, 'transfer', await verifyUploadDialog(t, 'transfer'));
  await emit({message: 'Upload failed. Choose a file to retry.', progress: 42, staged: null});
  console.log(kind, 'error', await verifyUploadDialog(t, 'error'));
  await emit({message: 'Ready. Choose Use this video to switch playback.', progress: 100, staged: {id: 'visual-only', name: 'Design review — a video with a comfortably wrapping filename.mp4', status: 'ready'}});
  console.log(kind, 'ready', await verifyUploadDialog(t, 'ready'));
  await emit({message: '', progress: 0, staged: {id: 'visual-only', name: 'Validating clip.webm', status: 'validating'}});
  assert.equal(await b.evaluate(t, "document.getElementById('use-upload').disabled"), true);
  assert.match(await b.evaluate(t, "document.getElementById('upload-file-state').textContent"), /Validating/);
  console.log(kind, 'validating', await verifyUploadDialog(t, 'validating'));
  await emit({message: '', progress: 100, staged: {id: 'visual-only', name: 'Design review.mp4', status: 'ready'}});
  await b.click(t, 'discard-upload');
  await until(() => b.evaluate(t, "!!document.getElementById('discard-upload-confirmation')"), 'confirmation');
  console.log(kind, 'confirmation', await verifyUploadDialog(t, 'confirmation'));
  await b.click(t, 'keep-upload');
  assert.equal(await b.evaluate(t, "!!document.getElementById('discard-upload-confirmation')"), false);
  if (kind === 'chrome') await b.send('Emulation.setDeviceMetricsOverride', {width: 480, height: 800, deviceScaleFactor: 1, mobile: false}, t.session);
  else await b.send('browsingContext.setViewport', {context: t.context, viewport: {width: 480, height: 800}});
  await emit({message: '', progress: 0, staged: {id: 'visual-only', name: 'a'.repeat(180) + '.mp4', status: 'ready'}});
  const prefix = process.env.UPLOAD_DIALOG_SCREENSHOTS;
  if (prefix) process.env.UPLOAD_DIALOG_SCREENSHOTS = prefix + '-narrow';
  console.log(kind, 'narrow', await verifyUploadDialog(t, 'ready'));
  // Opt-in diagnostic recreation of the old markup, never a real staged file.
  if (process.env.UPLOAD_DIALOG_BASELINE) {
    await b.evaluate(t, `(() => {const d=document.getElementById('upload-video-dialog');d.className='room-dialog';d.innerHTML='<h2>Upload a video</h2><p>One temporary video per room. MP4 H.264/AAC or WebM VP8/9/Opus (or no audio), up to 500 MiB. YouTube can continue while uploading; replacing an upload stops and deletes it first.</p><p>Files are removed after five continuous minutes empty or one hour without video playback or user interaction, even during conferencing. This does not end the call or delete chat. After a restart, upload the file again.</p><progress aria-label="Upload progress" max="100" value="0"></progress><p></p><p>sample-30s-720p.mp4</p><button class="primary-button">Use this video</button> <button class="secondary-button">Discard and replace</button> <button class="secondary-button">Close</button>';})()`);
    console.log(kind, 'original native progress', await b.evaluate(t, `(() => {const p=document.querySelector('#upload-video-dialog progress');const r=p.getBoundingClientRect();return {width:r.width,height:r.height,appearance:getComputedStyle(p).appearance,background:getComputedStyle(p).background}})()`));
    const data = kind === 'chrome' ? (await b.send('Page.captureScreenshot', {format: 'png'}, t.session)).data : (await b.send('browsingContext.captureScreenshot', {context: t.context})).data;
    await writeFile(resolve(process.env.UPLOAD_DIALOG_BASELINE + '-' + kind + '.png'), Buffer.from(data, 'base64'));
  }
  assert.deepEqual(b.errors, [], 'no application browser errors');
  console.log('PASS', kind, b.version);
} catch (error) {
  console.error('Visual fixture failed:', error.message, 'browser errors:', b.errors);
  for (const tab of b.tabs) {
    try { console.error(await b.evaluate(tab, "({path:location.pathname,text:document.body.innerText.slice(0,2500)})")); } catch { /* page already closed */ }
  }
  throw error;
} finally {
  if (context) await b.send('Target.disposeBrowserContext', {browserContextId: context});
  await b.close();
}
