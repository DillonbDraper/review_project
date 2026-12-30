import {until} from "./spike_browser.mjs";

export async function loginFixture(host, app, {email, password}) {
  if (!password) throw new Error("Regenerate the local fixture with scripts/playback_fixture.exs");
  const browser = host.browser;
  await browser.navigate(host, app + "/users/log-in", "ReviewProjectWeb.Hologram.LoginPage");
  await browser.setInput(host, "auth-email", email);
  await browser.setInput(host, "auth-password", password);
  await browser.click(host, "auth-submit");
  await until(() => browser.evaluate(host, "!!document.querySelector('#account-email')"), "password login");
}

export async function registerHost(host, app, email) {
  const password = crypto.randomUUID();
  await host.navigate("/users/register");
  await until(() => host.evaluate("globalThis.Hologram?.mountedPage === 'ReviewProjectWeb.Hologram.RegistrationPage'"), "registration");
  await host.fill("#auth-email", email);
  await host.fill("#auth-password", password);
  await host.fill("#auth-password_confirmation", password);
  await host.click("#auth-submit");
  await until(() => host.evaluate("location.pathname === '/users/check-email'"), "registration complete");
  const mailbox = await fetch(app + "/dev/mailbox/json").then(response => response.json());
  const mail = mailbox.data.find(item => item.text_body?.includes(email));
  const url = mail?.text_body.split("\n").find(line => line.includes("/users/confirm/"));
  if (!url) throw new Error("Missing local confirmation email");
  await host.navigate(new URL(url).pathname);
  await until(() => host.evaluate("globalThis.Hologram?.mountedPage === 'ReviewProjectWeb.Hologram.ConfirmPage'"), "confirmation");
  await host.fill("#auth-password", password);
  await host.click("#auth-submit");
}
