// Run with a fresh scripts/room_access_fixture.exs login token for each browser.
// This exercises navigation and real login forms, rather than fetch-only login.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";

const origin = process.env.APP_URL || "https://192.168.1.58:4001";
const path = `${origin}/dev/spikes/room-access`;
const fixture = JSON.parse(await readFile(".spike-access/fixture.json", "utf8"));
const browser = await SpikeBrowser.connect(process.env.BROWSER || "chrome");
let context;
if (browser.kind === "chrome") ({browserContextId: context} = await browser.send("Target.createBrowserContext"));
const evaluate = (tab, expression) => browser.evaluate(tab, expression);
async function navigateDocument(tab, url) {
  if (browser.kind === "chrome") await browser.send("Page.navigate", {url}, tab.session);
  else await browser.send("browsingContext.navigate", {context: tab.context, url, wait: "complete"});
}
async function waitForAuth(tab, signedIn) {
  await until(async () => {
    const state = await evaluate(tab, `({text:document.getElementById('access-auth-status')?.textContent, login:!!document.getElementById('access-login')})`);
    return signedIn ? state.text?.includes(fixture.email) && !state.login : state.text?.includes("Not signed in") && state.login;
  }, signedIn ? "signed-in account displayed" : "guest login status displayed");
}
try {
  const tab = await browser.open(`${path}?ice=relay-tls`, undefined, context);
  await waitForAuth(tab, false);
  await browser.click(tab, "access-login");
  await until(() => evaluate(tab, `location.pathname === '/users/log-in' && !!document.getElementById('login_form_magic') && !!document.querySelector('.phx-connected')`), "login navigation");

  // The fixture supplies the email token without sending mail. From this point
  // use the same confirmation form and browser navigation as an emailed link.
  await navigateDocument(tab, `${origin}/users/log-in/${fixture.login_token}`);
  await until(() => evaluate(tab, `!!document.querySelector('.phx-connected') && !!document.querySelector('#login_form button, #confirmation_form button')`), "email confirmation form");
  await evaluate(tab, `document.querySelector('#login_form button, #confirmation_form button').id = 'auth-test-submit'`);
  await browser.click(tab, "auth-test-submit");
  await until(() => evaluate(tab, `globalThis.Hologram?.mountedPage === 'ReviewProjectWeb.Hologram.Spikes.RoomAccessPage'`), "login returns to spike");
  await waitForAuth(tab, true);
  assert.equal(await evaluate(tab, `new URL(performance.getEntriesByType('navigation')[0].name).searchParams.get('ice')`), "relay-tls");
  console.log(`PASS ${browser.kind}: actual sign-in link and confirmation return to spike with ICE mode and account status`);

  await browser.navigate(tab, path);
  await waitForAuth(tab, true);
  const reopened = await browser.open(path, undefined, context);
  await waitForAuth(reopened, true);
  console.log(`PASS ${browser.kind}: refresh/direct navigation and a new tab recognize the signed-in account`);

  await browser.setInput(tab, "access-name", "Login regression owner");
  await browser.click(tab, "sync-create");
  await until(async () => (await browser.sample(tab))?.connected, "room created after UI login");
  assert.equal((await browser.sample(tab)).role, "host");
  await until(() => evaluate(tab, `document.getElementById('sync-invite').href.includes('/room/')`), "room invitation rendered");
  const invite = await evaluate(tab, `document.getElementById('sync-invite').href`);
  // Hologram mounts on animation frames, which Chrome suspends in hidden tabs.
  await browser.activate(reopened);
  await browser.navigate(reopened, invite);
  await waitForAuth(reopened, true);
  await browser.setInput(reopened, "access-name", "Returning owner");
  await browser.click(reopened, "sync-join");
  await until(async () => (await browser.sample(reopened))?.connected, "owner rejoins invitation");
  assert.equal((await browser.sample(reopened)).role, "host");
  console.log(`PASS ${browser.kind}: account can create a room and reclaim ownership through its invitation`);

  // Log out in another tab and bring the original test page back into view.
  // Its status must be refreshed without reloading the Hologram document.
  await evaluate(reopened, `(async () => {const a=await fetch('/dev/spikes/room-access/session').then(r=>r.json()); await fetch('/users/log-out',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','x-csrf-token':a.csrf_token},body:new URLSearchParams({_method:'delete'})});})()`);
  await browser.activate(reopened);
  await browser.activate(tab);
  await waitForAuth(tab, false);
  assert.equal(browser.errors.length, 0, "no application JavaScript errors");
  console.log(`PASS ${browser.kind}: returning to an open spike tab refreshes account status after logout`);
} catch (error) {
  await writeFile(".spike-access/auth-browser-errors.json", JSON.stringify(browser.errors, null, 2));
  throw error;
} finally {
  if (context) await browser.send("Target.disposeBrowserContext", {browserContextId: context});
  await browser.close();
}
