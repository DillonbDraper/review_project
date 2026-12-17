import {SpikeBrowser} from './spike_browser.mjs';

// Hologram's development profiler logs every interpreted function call. CDP's
// Runtime domain retains/streams those logs and distorts a multi-tab benchmark.
// Capture application errors in-page while leaving Runtime.evaluate available.
export async function drawingBrowser() {
  const browser=await SpikeBrowser.connect('chrome');
  const navigate=browser.navigate.bind(browser);
  const source=`window.__drawingErrors=[];
    addEventListener('error',e=>__drawingErrors.push(String(e.error?.stack||e.error?.text||e.message||e.error||'Unknown browser error')),true);
    addEventListener('unhandledrejection',e=>__drawingErrors.push(String(e.reason?.stack||e.reason?.text||e.reason)),true);
    const originalError=console.error.bind(console);
    console.error=(...args)=>{__drawingErrors.push(args.map(String).join(' '));originalError(...args);};`;
  browser.navigate=async(tab,...args)=>{
    if(!tab.drawingCapture){
      await browser.send('Runtime.disable',{},tab.session);
      await browser.send('Page.addScriptToEvaluateOnNewDocument',{source},tab.session);
      tab.drawingCapture=true;
    }
    return navigate(tab,...args);
  };
  browser.drawingErrors=async()=>[
    ...browser.errors,
    ...(await Promise.all(browser.tabs.map(tab=>browser.evaluate(tab,'window.__drawingErrors||[]')))).flat()
  ];
  return browser;
}
