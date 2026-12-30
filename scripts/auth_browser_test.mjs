// Run against an isolated development database and local Swoosh mailbox.
import assert from "node:assert/strict";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";

const app = process.env.APP_URL || "http://localhost:4000";
const browser = await SpikeBrowser.connect(process.env.AUTH_BROWSER || "chrome");
const email = `auth-${Date.now()}@example.test`;
const password = crypto.randomUUID();
const replacement = crypto.randomUUID();
const page = name => "ReviewProjectWeb.Hologram." + name + "Page";
const context = browser.kind === "chrome"
  ? (await browser.send("Target.createBrowserContext", {disposeOnDetach: true})).browserContextId
  : (await browser.send("browser.createUserContext")).userContext;
let tab;
const evaluate = expression => browser.evaluate(tab, expression);
const wait = name => until(() => evaluate(`globalThis.Hologram?.mountedPage === "${page(name)}"`), name, 10000);
const click = id => browser.click(tab, id);
const fill = (id, value) => browser.setInput(tab, "auth-" + id, value);

async function followEmail(path, name) {
  let url;
  await until(async () => {
    const mailbox = await fetch(app + "/dev/mailbox/json").then(response => response.json());
    url = mailbox.data.find(message => message.text_body.includes(email) && message.text_body.includes(path))
      ?.text_body.split("\n").find(line => line.includes(path));
    return url;
  }, "local " + name + " email", 10000);
  await browser.navigate(tab, app + new URL(url).pathname, page(name));
}

try {
  tab = await browser.open(app + "/users/register", page("Registration"), context);
  await fill("email", email);
  await fill("password", password);
  await click("toggle-password");
  await until(() => evaluate("document.querySelector('#auth-password').type === 'text'"), "show password", 3000);
  await click("toggle-password");
  await fill("password_confirmation", "wrong");
  await click("auth-submit");
  await until(() => evaluate("!!document.querySelector('#password_confirmation-feedback .field-error')"), "mismatch", 3000);
  await fill("password_confirmation", password);
  await click("auth-submit");
  await wait("CheckEmail");
  await followEmail("/users/confirm/", "Confirm");
  await fill("password", password);
  await click("auth-submit");
  await wait("Watch");
  assert.equal(await evaluate("document.querySelector('#account-email').textContent"), email);
  await evaluate("document.querySelector('#log-out-form').requestSubmit()");
  await wait("Landing");
  await evaluate("document.querySelector('#flash-info button').click()");
  await click("log-in");
  await wait("Login");
  await click("forgot-password");
  await wait("ForgotPassword");
  await fill("email", email);
  await click("auth-submit");
  await followEmail("/users/reset-password/", "ResetPassword");
  await fill("password", replacement);
  await fill("password_confirmation", replacement);
  await click("auth-submit");
  await wait("Login");
  assert.equal(await evaluate("document.querySelector('#auth-email').value"), email);
  await fill("password", replacement);
  await click("auth-submit");
  await wait("Watch");
  assert.equal(await evaluate("document.querySelector('#account-email').textContent"), email);
  assert.deepEqual(browser.errors, []);
  console.log("PASS registration, confirmation, logout, recovery and password login");
} catch (error) {
  if (tab) console.error(await evaluate("document.body.innerText.slice(0, 350)"), browser.errors);
  throw error;
} finally {
  if (browser.kind === "firefox") await browser.send("browser.removeUserContext", {userContext: context});
  await browser.close();
}
